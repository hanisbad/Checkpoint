#pragma once
#ifndef UNICODE
#define UNICODE
#endif
#define _UNICODE
#define NOMINMAX
#include <windows.h>
#include <shlobj.h>
#include <shlwapi.h>
#include <shlguid.h>
#include <string>
#include <vector>
#include <memory>
#include <atomic>
#include <algorithm>

inline constexpr CLSID SelectionId = {0xfd9db2c3,0xe702,0x4b51,{0x89,0x11,0xf2,0x47,0x70,0x5b,0x4e,0x54}};
inline constexpr CLSID BackgroundId = {0x09e8b35c,0xef73,0x477c,{0x92,0xa3,0xc4,0x5d,0x5f,0xbc,0xd6,0xcf}};

template<class T> struct ComPtr {
    T* ptr = nullptr;
    ~ComPtr(){if(ptr)ptr->Release();}
    ComPtr()=default;
    ComPtr(const ComPtr&)=delete;
    ComPtr& operator=(const ComPtr&)=delete;
    T* operator->() const {return ptr;}
};
