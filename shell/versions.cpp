// Tiny apartment-threaded shell extension. No filesystem walk or DB writes in Explorer.
// The app validates the folder and version again and asks before destructive actions.
#include "commands.hpp"
#include <new>

namespace {
using std::wstring;
struct sqlite3;
struct sqlite3_stmt;
extern "C" {
int sqlite3_open_v2(const char*,sqlite3**,int,const char*);
int sqlite3_close(sqlite3*);
int sqlite3_prepare_v2(sqlite3*,const char*,int,sqlite3_stmt**,const char**);
int sqlite3_bind_text16(sqlite3_stmt*,int,const void*,int,void(*)(void*));
int sqlite3_step(sqlite3_stmt*);
long long sqlite3_column_int64(sqlite3_stmt*,int);
const void* sqlite3_column_text16(sqlite3_stmt*,int);
int sqlite3_finalize(sqlite3_stmt*);
}

HMODULE module;
std::atomic<long> objects{0};

std::string utf8(const wchar_t* text) {
    int size=WideCharToMultiByte(CP_UTF8,0,text,-1,nullptr,0,nullptr,nullptr);
    std::string out(size,0);
    if(size)WideCharToMultiByte(CP_UTF8,0,text,-1,out.data(),size,nullptr,nullptr);
    return out;
}

wstring appPath() {
    wchar_t file[32768]{};
    DWORD n=GetModuleFileNameW(module,file,32768);
    if(!n||n>=32768)return {};
    wstring path(file,n);
    return path.substr(0,path.find_last_of(L'\\')+1)+L"Checkpoint.exe";
}

wstring pathOf(IShellItemArray* items) {
    DWORD n=0;
    ComPtr<IShellItem> item;
    if(!items || FAILED(items->GetCount(&n)) || n!=1 || FAILED(items->GetItemAt(0,&item.ptr)))return {};
    PWSTR raw=nullptr;
    if(FAILED(item->GetDisplayName(SIGDN_FILESYSPATH,&raw)))return {};
    std::unique_ptr<wchar_t,decltype(&CoTaskMemFree)> cleanup(raw,CoTaskMemFree);
    return raw;
}

wstring siteFolder(IUnknown* site) {
    ComPtr<IServiceProvider> services;
    ComPtr<IFolderView> view;
    ComPtr<IPersistFolder2> folder;
    if(!site || FAILED(site->QueryInterface(IID_PPV_ARGS(&services.ptr))) ||
        FAILED(services->QueryService(SID_SFolderView,IID_PPV_ARGS(&view.ptr))) ||
        FAILED(view->GetFolder(IID_PPV_ARGS(&folder.ptr))))return {};
    PIDLIST_ABSOLUTE pidl=nullptr;
    if(FAILED(folder->GetCurFolder(&pidl)))return {};
    wchar_t buf[32768]{};
    BOOL ok=SHGetPathFromIDListEx(pidl,buf,32768,GPFIDL_DEFAULT);
    CoTaskMemFree(pidl);
    return ok?buf:L"";
}

struct Row {
    wstring title;
    long long id;
};
wstring localDate(long long millis) {
    if(millis<0||millis>253402300799999LL)return {};
    ULARGE_INTEGER ticks;
    ticks.QuadPart=116444736000000000ULL+static_cast<ULONGLONG>(millis)*10000;
    FILETIME time{ticks.LowPart,ticks.HighPart};
    SYSTEMTIME utc{},local{};
    if(!FileTimeToSystemTime(&time,&utc)||
       !SystemTimeToTzSpecificLocalTime(nullptr,&utc,&local))return {};
    wchar_t text[40]{};
    swprintf(text,40,L"   \u00b7   %02u/%02u  %02u:%02u:%02u",local.wMonth,local.wDay,
             local.wHour,local.wMinute,local.wSecond);
    return text;
}
std::vector<Row> recent(const wstring& folder) {
    std::vector<Row> rows;
    PWSTR local=nullptr;
    if(folder.empty()||FAILED(SHGetKnownFolderPath(FOLDERID_LocalAppData,
        KF_FLAG_DONT_VERIFY|0x10000,nullptr,&local)))return rows;
    std::unique_ptr<wchar_t,decltype(&CoTaskMemFree)> cleanup(local,CoTaskMemFree);
    auto filename=utf8((wstring(local)+L"\\app.checkpoint.versions\\history.sqlite3").c_str());
    sqlite3* raw=nullptr;
    constexpr int readOnly=1;
    const int rc=sqlite3_open_v2(filename.c_str(),&raw,readOnly,nullptr);
    std::unique_ptr<sqlite3,decltype(&sqlite3_close)> db(raw,sqlite3_close);
    if(rc!=0)return rows;
    // Zero busy timeout. A busy, absent or damaged database just omits the shortcuts.
    constexpr char sql[]=
        "SELECT v.id,substr(v.label,1,38),v.stamp "
        "FROM folders f JOIN versions v ON v.folder=f.id AND v.branch=f.active "
        "WHERE f.path=? ORDER BY v.id DESC LIMIT 7";
    sqlite3_stmt* stmt=nullptr;
    if(sqlite3_prepare_v2(raw,sql,-1,&stmt,nullptr)!=0)return rows;
    std::unique_ptr<sqlite3_stmt,decltype(&sqlite3_finalize)> done(stmt,sqlite3_finalize);
    if(sqlite3_bind_text16(stmt,1,folder.c_str(),-1,nullptr)!=0)return rows;
    while(sqlite3_step(stmt)==100) {
        auto title=static_cast<const wchar_t*>(sqlite3_column_text16(stmt,1));
        if(!title)continue;
        wstring display;
        for(;*title;++title){
            if(*title==L'&')display+=L'&';
            display+=*title;
        }
        rows.push_back({display+localDate(sqlite3_column_int64(stmt,2)),sqlite3_column_int64(stmt,0)});
    }
    return rows;
}

enum class Kind { Root, Save, Open, Version, Delete };
struct Item {
    Kind kind;
    wstring title;
    long long id=0;
};

template<class Derived> class Counter {
    std::atomic<ULONG> refs{1};
protected:
    Counter(){++objects;}
    ~Counter(){--objects;}
    ULONG add(){return ++refs;}
    ULONG drop(){ULONG n=--refs;if(!n)delete static_cast<Derived*>(this);return n;}
};

class Command final: public IExplorerCommand, public IObjectWithSite, public Counter<Command> {
    Item item;
    wstring folder;
    const bool background;
    IUnknown* site=nullptr;
    // Some Explorer hosts ask for the enumerator before providing the selection.
    // Keep that selection local to this root, and freeze it on first enumeration.
    std::shared_ptr<wstring> pending;
    void capture(IShellItemArray* items) {
        if(item.kind!=Kind::Root&&!folder.empty())return;
        wstring path=pathOf(items);
        if(path.empty()&&background)path=siteFolder(site);
        if(!path.empty()){
            folder=std::move(path);
            if(pending && pending->empty())*pending=folder;
        }
    }
public:
    Command(Item value, wstring path, bool bg):item(std::move(value)),folder(std::move(path)),background(bg){}
    ~Command(){ if(site)site->Release(); }
    IFACEMETHODIMP QueryInterface(REFIID iid,void** result) override {
        if(!result)return E_POINTER;
        *result=nullptr;
        if(iid==IID_IUnknown||iid==IID_IExplorerCommand)*result=static_cast<IExplorerCommand*>(this);
        else if(iid==IID_IObjectWithSite)*result=static_cast<IObjectWithSite*>(this);
        else return E_NOINTERFACE;
        AddRef();return S_OK;
    }
    IFACEMETHODIMP_(ULONG) AddRef() override {return add();}
    IFACEMETHODIMP_(ULONG) Release() override {return drop();}
    IFACEMETHODIMP SetSite(IUnknown* next) override {
        if(next)next->AddRef();
        if(site)site->Release();
        site=next;
        if(item.kind==Kind::Root){folder.clear();pending.reset();}
        return S_OK;
    }
    IFACEMETHODIMP GetSite(REFIID iid,void** out) override {
        if(!out)return E_POINTER;
        *out=nullptr;
        return site?site->QueryInterface(iid,out):E_FAIL;
    }
    IFACEMETHODIMP GetTitle(IShellItemArray* items,PWSTR* text) override try {
        if(!text)return E_POINTER;
        *text=nullptr;
        capture(items);
        return SHStrDupW(item.title.c_str(),text);
    }catch(...){return E_OUTOFMEMORY;}
    IFACEMETHODIMP GetIcon(IShellItemArray*,PWSTR* icon) override try {
        if(!icon)return E_POINTER;
        *icon=nullptr;
        if(item.kind!=Kind::Root&&item.kind!=Kind::Open)return E_NOTIMPL;
        return SHStrDupW((appPath()+L",0").c_str(),icon);
    }catch(...){return E_OUTOFMEMORY;}
    IFACEMETHODIMP GetToolTip(IShellItemArray*,PWSTR* tip) override {
        if(tip)*tip=nullptr;
        return E_NOTIMPL;
    }
    IFACEMETHODIMP GetCanonicalName(GUID* id) override {
        if(!id)return E_POINTER;
        *id=background?BackgroundId:SelectionId;
        id->Data2^=static_cast<unsigned short>(item.kind);
        if(item.kind==Kind::Version)id->Data1^=static_cast<unsigned long>(item.id);
        return S_OK;
    }
    IFACEMETHODIMP GetState(IShellItemArray* items,BOOL,EXPCMDSTATE* state) override try {
        if(!state)return E_POINTER;
        *state=ECS_HIDDEN;
        DWORD count=0;
        if(items&&SUCCEEDED(items->GetCount(&count))&&count>1)return S_OK;
        DWORD enabled=1, size=sizeof enabled;
        RegGetValueW(HKEY_CURRENT_USER,L"Software\\Checkpoint\\Versions",L"Enabled",RRF_RT_REG_DWORD,nullptr,&enabled,&size);
        if(!enabled)return S_OK;
        capture(items);
        if(!folder.empty() || background || !items)*state=ECS_ENABLED;
        return S_OK;
    }catch(...){return E_OUTOFMEMORY;}
    IFACEMETHODIMP GetFlags(EXPCMDFLAGS* flags) override {
        if(!flags)return E_POINTER;
        *flags=item.kind==Kind::Root?ECF_HASSUBCOMMANDS:ECF_DEFAULT;
        return S_OK;
    }
    IFACEMETHODIMP Invoke(IShellItemArray* items,IBindCtx*) override try {
        capture(items);
        if(folder.empty()||folder.find(L'"')!=wstring::npos||folder.back()==L'\\')return E_INVALIDARG;
        if(items&&!background){
            const auto selected=pathOf(items);
            if(!selected.empty()&&_wcsicmp(selected.c_str(),folder.c_str())!=0)return E_INVALIDARG;
        }
        const auto exe=appPath();
        if(exe.empty())return E_FAIL;
        wstring verb=L"--versions";
        if(item.kind==Kind::Save)verb=L"--save";
        if(item.kind==Kind::Delete)verb=L"--delete-version";
        if(item.kind==Kind::Version)verb=L"--restore-version";
        wstring command=L"\""+exe+L"\" "+verb+L" \""+folder+L"\"";
        if(item.kind==Kind::Version)command+=L" "+std::to_wstring(item.id);
        STARTUPINFOW si{};si.cb=sizeof si;
        PROCESS_INFORMATION process{};
        if(!CreateProcessW(exe.c_str(),command.data(),nullptr,nullptr,FALSE,0,nullptr,nullptr,&si,&process))
            return HRESULT_FROM_WIN32(GetLastError());
        CloseHandle(process.hThread);CloseHandle(process.hProcess);
        return S_OK;
    }catch(...){return E_OUTOFMEMORY;}
    IFACEMETHODIMP EnumSubCommands(IEnumExplorerCommand**) override;
};

class Commands final: public IEnumExplorerCommand, public Counter<Commands> {
    std::vector<Item> items;
    wstring path;
    bool background;
    size_t pos;
    std::shared_ptr<wstring> pending;
    void load(){
        if(!items.empty())return;
        if(pending && !pending->empty())path=*pending;
        auto saved=recent(path);
        std::vector<Item> choices={{Kind::Save,L"Save version\u2026"},{Kind::Open,L"Open with Checkpoint"}};
        for(const auto& row:saved)choices.push_back({Kind::Version,row.title,row.id});
        if(!saved.empty())choices.push_back({Kind::Delete,L"Delete version\u2026"});
        items.swap(choices);
        pending.reset();
    }
public:
    Commands(const wstring& p,bool bg,std::shared_ptr<wstring> wait):path(p),background(bg),pos(0),pending(std::move(wait)){}
    IFACEMETHODIMP QueryInterface(REFIID iid,void** result) override {
        if(!result)return E_POINTER;
        *result=nullptr;
        if(iid!=IID_IUnknown&&iid!=IID_IEnumExplorerCommand)return E_NOINTERFACE;
        *result=static_cast<IEnumExplorerCommand*>(this);AddRef();return S_OK;
    }
    IFACEMETHODIMP_(ULONG) AddRef() override {return add();}
    IFACEMETHODIMP_(ULONG) Release() override {return drop();}
    IFACEMETHODIMP Next(ULONG count,IExplorerCommand** out,ULONG* fetched) override {
        if(fetched)*fetched=0;
        if(!out||(!fetched&&count!=1))return E_POINTER;
        ULONG n=0;
        try {
            load();
            while(n<count&&pos<items.size()) {
                out[n]=new Command(items[pos],path,background);
                ++pos;++n;
            }
        }catch(...){
            pos-=n;
            while(n)out[--n]->Release();
            return E_OUTOFMEMORY;
        }
        if(fetched)*fetched=n;
        return n==count?S_OK:S_FALSE;
    }
    IFACEMETHODIMP Skip(ULONG count) override try {
        load();
        auto n=std::min<size_t>(count,items.size()-pos);pos+=n;
        return n==count?S_OK:S_FALSE;
    }catch(...){return E_OUTOFMEMORY;}
    IFACEMETHODIMP Reset() override {pos=0;return S_OK;}
    IFACEMETHODIMP Clone(IEnumExplorerCommand** out) override try {
        if(!out)return E_POINTER;
        *out=nullptr;
        auto copy=std::make_unique<Commands>(path,background,pending);
        copy->items=items;copy->pos=pos;
        *out=copy.release();return S_OK;
    }catch(...){return E_OUTOFMEMORY;}
};

HRESULT Command::EnumSubCommands(IEnumExplorerCommand** result) try {
    if(!result)return E_POINTER;
    *result=nullptr;
    if(item.kind!=Kind::Root)return E_NOTIMPL;
    if(folder.empty()&&background)folder=siteFolder(site);
    if(folder.empty() && !pending)pending=std::make_shared<wstring>();
    *result=new Commands(folder,background,folder.empty()?pending:nullptr);
    return S_OK;
}catch(...){return E_OUTOFMEMORY;}

class Factory final: public IClassFactory, public Counter<Factory> {
    const bool background;
public:
    explicit Factory(bool bg):background(bg){}
    IFACEMETHODIMP_(ULONG) AddRef() override {return add();}
    IFACEMETHODIMP_(ULONG) Release() override {return drop();}
    IFACEMETHODIMP QueryInterface(REFIID iid,void** result) override {
        if(!result)return E_POINTER;
        *result=nullptr;
        if(iid!=IID_IUnknown&&iid!=IID_IClassFactory)return E_NOINTERFACE;
        *result=static_cast<IClassFactory*>(this);AddRef();return S_OK;
    }
    IFACEMETHODIMP CreateInstance(IUnknown* outer,REFIID iid,void** out) override try {
        if(!out)return E_POINTER;
        *out=nullptr;
        if(outer)return CLASS_E_NOAGGREGATION;
        auto cmd=new Command({Kind::Root,L"Versions"},L"",background);
        auto hr=cmd->QueryInterface(iid,out);cmd->Release();return hr;
    }catch(...){return E_OUTOFMEMORY;}
    IFACEMETHODIMP LockServer(BOOL lock) override {objects+=lock?1:-1;return S_OK;}
};
}
extern "C" BOOL WINAPI DllMain(HMODULE mod,DWORD reason,LPVOID) {
    if(reason==DLL_PROCESS_ATTACH)module=mod;
    return TRUE;
}
extern "C" __declspec(dllexport) HRESULT WINAPI DllCanUnloadNow() {
    return objects==0?S_OK:S_FALSE;
}
extern "C" __declspec(dllexport) HRESULT WINAPI DllGetClassObject(REFCLSID id,REFIID iid,void** out) {
    if(!out)return E_POINTER;
    *out=nullptr;
    if(id!=SelectionId&&id!=BackgroundId)return CLASS_E_CLASSNOTAVAILABLE;
    auto f=new(std::nothrow) Factory(id==BackgroundId);
    if(!f)return E_OUTOFMEMORY;
    auto hr=f->QueryInterface(iid,out);f->Release();return hr;
}
