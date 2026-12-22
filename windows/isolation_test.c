#include <winsock2.h>
#include <windows.h>
#include <stdio.h>
int wmain(int argc,wchar_t **args){
 if(argc>=3 && !wcscmp(args[argc-2],L"peer-check")){
  HANDLE probe=CreateFileW(args[argc-1],GENERIC_READ,FILE_SHARE_READ,NULL,OPEN_EXISTING,0,NULL);
  if(probe!=INVALID_HANDLE_VALUE||GetLastError()!=ERROR_ACCESS_DENIED)return 12;
  printf("concurrent job denied\n");
  return 0;
 }
 if(argc<10)return 1;
 wchar_t **v=args+argc-9;
 setvbuf(stdout,NULL,_IONBF,0);
 printf("fixture pid %lu\n",GetCurrentProcessId());
 HANDLE manifest=CreateFileW(v[0],GENERIC_READ,FILE_SHARE_READ,NULL,OPEN_EXISTING,0,NULL);
 if(manifest==INVALID_HANDLE_VALUE)return 7;
 CloseHandle(manifest);
 printf("manifest readable\n");
 ACTCTXW act={sizeof(act)};
 act.lpSource=v[0];
 FILETIME ft;
 GetSystemTimePreciseAsFileTime(&ft);
 printf("activation begins %llu\n",((unsigned long long)ft.dwHighDateTime<<32)|ft.dwLowDateTime);
 HANDLE ctx=CreateActCtxW(&act);
 printf("standalone manifest status %lu\n",ctx==INVALID_HANDLE_VALUE?GetLastError():0);
 GetSystemTimePreciseAsFileTime(&ft);
 printf("activation ends %llu\n",((unsigned long long)ft.dwHighDateTime<<32)|ft.dwLowDateTime);
 if(ctx!=INVALID_HANDLE_VALUE)ReleaseActCtx(ctx);
 printf("testing file limits\n");
 HANDLE h=CreateFileW(v[1],GENERIC_READ,FILE_SHARE_READ,NULL,OPEN_EXISTING,0,NULL);
 if(h!=INVALID_HANDLE_VALUE||GetLastError()!=ERROR_ACCESS_DENIED)return 2;
 h=CreateFileW(v[2],GENERIC_WRITE,0,NULL,OPEN_EXISTING,0,NULL);
 if(h!=INVALID_HANDLE_VALUE||GetLastError()!=ERROR_ACCESS_DENIED)return 3;
 printf("file limits passed\n");
 h=CreateFileW(v[5],GENERIC_READ,FILE_SHARE_READ,NULL,OPEN_EXISTING,0,NULL);
 if(h==INVALID_HANDLE_VALUE)return 8;
 CloseHandle(h);
 printf("all-applications fixture readable\n");
 h=CreateFileW(v[6],GENERIC_READ,FILE_SHARE_READ,NULL,OPEN_EXISTING,0,NULL);
 if(h!=INVALID_HANDLE_VALUE||GetLastError()!=ERROR_ACCESS_DENIED)return 9;
 printf("other package denied\n");
 HKEY key;
 LONG status=RegOpenKeyExW(HKEY_LOCAL_MACHINE,L"SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\SideBySide",0,KEY_READ,&key);
 printf("SideBySide key read status %ld\n",status);
 if(!status)RegCloseKey(key);
 WSADATA data;
 int w=WSAStartup(MAKEWORD(2,2),&data); printf("winsock %d\n",w);if(w)return 4;
 SOCKET sock=socket(AF_INET,SOCK_STREAM,0);
 struct sockaddr_in dest={0};
 dest.sin_family=AF_INET;dest.sin_port=htons(_wtoi(v[4]));dest.sin_addr.s_addr=htonl(INADDR_LOOPBACK);
 printf("socket status %d\n",sock==INVALID_SOCKET?WSAGetLastError():0);
 if(sock==INVALID_SOCKET||connect(sock,(struct sockaddr*)&dest,sizeof(dest))==0)return 5;
 printf("loopback refusal %d\n",WSAGetLastError());
 closesocket(sock);
 sock=socket(AF_INET,SOCK_STREAM,0);
 dest.sin_family=AF_INET;
 unsigned int a,b,c,d;
 if(swscanf_s(v[7],L"%u.%u.%u.%u",&a,&b,&c,&d)!=4 || a==127)return 10;
 dest.sin_addr.s_addr=htonl(a<<24|b<<16|c<<8|d);
 dest.sin_port=htons(_wtoi(v[8]));
 if(sock==INVALID_SOCKET||connect(sock,(struct sockaddr*)&dest,sizeof(dest))==0)return 11;
 printf("host interface refusal %d\n",WSAGetLastError());
 closesocket(sock);
 h=CreateFileW(v[3],GENERIC_WRITE,0,NULL,CREATE_NEW,0,NULL);
 DWORD n;
 if(h==INVALID_HANDLE_VALUE||!WriteFile(h,"ok",2,&n,NULL)||n!=2)return 6;
 CloseHandle(h);
 return 0;
}
