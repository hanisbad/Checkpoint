// End-to-end interface test. Enumerate against the installed COM class in either
// order used by different Explorer menu surfaces. Optional index invokes the child.
#include "commands.hpp"
#include <cstdio>

static void check(HRESULT hr) { if(FAILED(hr))throw hr; }
int wmain(int argc,wchar_t** argv) {
    if(argc<2)return 2;
    try {
        check(CoInitializeEx(nullptr,COINIT_APARTMENTTHREADED));
        ComPtr<IShellItem> folder;
        check(SHCreateItemFromParsingName(argv[1],nullptr,IID_PPV_ARGS(&folder.ptr)));
        ComPtr<IShellItemArray> items;
        check(SHCreateShellItemArrayFromShellItem(folder.ptr,IID_PPV_ARGS(&items.ptr)));
        ComPtr<IExplorerCommand> root;
        check(CoCreateInstance(SelectionId,nullptr,CLSCTX_ALL,IID_PPV_ARGS(&root.ptr)));
        EXPCMDFLAGS flags;
        check(root->GetFlags(&flags));
        if(!(flags&ECF_HASSUBCOMMANDS))return 3;
        const bool early=argc>2&&std::wstring(argv[2])==L"early";
        EXPCMDSTATE state=0;
        if(!early)check(root->GetState(items.ptr,TRUE,&state));
        ComPtr<IEnumExplorerCommand> children;
        check(root->EnumSubCommands(&children.ptr));
        if(early)check(root->GetState(items.ptr,TRUE,&state));
        if(state==ECS_HIDDEN)return 4;
        for(unsigned n=0;n<25;++n) {
            ComPtr<IExplorerCommand> child;
            if(children->Next(1,&child.ptr,nullptr)!=S_OK)break;
            check(child->GetState(items.ptr,TRUE,&state));
            if(state==ECS_HIDDEN)continue;
            PWSTR name=nullptr;
            check(child->GetTitle(items.ptr,&name));
            char line[1024]{};
            WideCharToMultiByte(CP_UTF8,0,name,-1,line,sizeof line,nullptr,nullptr);
            printf("%u %s\n",n,line);
            CoTaskMemFree(name);
            if(argc>3&&wcstol(argv[3],nullptr,10)==long(n))check(child->Invoke(items.ptr,nullptr));
        }
    }catch(HRESULT hr){
        fprintf(stderr,"Shell test failed 0x%08lX\n",hr);return 1;
    }
    CoUninitialize();
    return 0;
}
