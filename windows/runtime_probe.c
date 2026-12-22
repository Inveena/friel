// Diagnostic only. Runs in a disposable sandbox copy on the CI host.
#include <windows.h>
#include <stdio.h>
int main(void) {
 wchar_t file[32768];
 GetModuleFileNameW(NULL,file,32768);
 wcscpy_s(wcsrchr(file,L'\\')+1,32,L"server\\jvm.dll");
 HANDLE h=CreateFileW(file,GENERIC_READ|GENERIC_EXECUTE,FILE_SHARE_READ,NULL,OPEN_EXISTING,0,NULL);
 printf("file read/execute %lu\n", h==INVALID_HANDLE_VALUE?GetLastError():0);
 if(h!=INVALID_HANDLE_VALUE)CloseHandle(h);
 ACTCTXW act={sizeof(act)};
 act.dwFlags=ACTCTX_FLAG_RESOURCE_NAME_VALID;
 act.lpSource=file;
 act.lpResourceName=MAKEINTRESOURCEW(2);
 HANDLE ac=CreateActCtxW(&act);
 printf("activation %lu\n",ac==INVALID_HANDLE_VALUE?GetLastError():0);
 if(ac!=INVALID_HANDLE_VALUE)ReleaseActCtx(ac);
 HMODULE stub=LoadLibraryExW(file,NULL,DONT_RESOLVE_DLL_REFERENCES);
 printf("image %lu\\n",stub?0:GetLastError());
 if(stub) {
   BYTE *base=(BYTE*)stub;
   IMAGE_NT_HEADERS *nt=(IMAGE_NT_HEADERS*)(base+((IMAGE_DOS_HEADER*)base)->e_lfanew);
   IMAGE_IMPORT_DESCRIPTOR *imports=(IMAGE_IMPORT_DESCRIPTOR*)(base+nt->OptionalHeader.DataDirectory[IMAGE_DIRECTORY_ENTRY_IMPORT].VirtualAddress);
   for(;imports->Name;++imports){
      char *n=(char*)base+imports->Name;
      HMODULE dep=LoadLibraryA(n);
      if(!dep)printf("missing dependency %s %lu\n",n,GetLastError());
   }
   FreeLibrary(stub);
 }
 const wchar_t *names[]={L"msvcp140.dll",L"vcruntime140.dll",L"vcruntime140_1.dll",L"winmm.dll",L"ws2_32.dll",L"dbghelp.dll",L"version.dll",L"jli.dll",L"powrprof.dll",L"umpdc.dll",L"psapi.dll",L"bcrypt.dll",L"advapi32.dll",L"user32.dll",L"api-ms-win-crt-stdio-l1-1-0.dll",L"api-ms-win-crt-environment-l1-1-0.dll",L"server\\jvm.dll",file,NULL};
 for(int i=0;names[i];++i){
 HMODULE mod=LoadLibraryW(names[i]);
 DWORD err=mod?0:GetLastError();
 printf("library %ls %lu\n",names[i],err);
 }
 HMODULE alt=LoadLibraryExW(file,NULL,LOAD_LIBRARY_SEARCH_SYSTEM32|LOAD_LIBRARY_SEARCH_APPLICATION_DIR|LOAD_LIBRARY_SEARCH_DLL_LOAD_DIR);
 printf("explicit path %lu\n",alt?0:GetLastError());
 HMODULE flat=LoadLibraryW(L"flat.dll");
 printf("flat %lu\n",flat?0:GetLastError());
 return 0;
}
