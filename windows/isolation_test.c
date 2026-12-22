#include <winsock2.h>
#include <windows.h>
#include <stdio.h>
int wmain(int argc,wchar_t **args){
 if(argc<6)return 1;
 wchar_t **v=args+argc-5;
 HANDLE h=CreateFileW(v[1],GENERIC_READ,FILE_SHARE_READ,NULL,OPEN_EXISTING,0,NULL);
 if(h!=INVALID_HANDLE_VALUE||GetLastError()!=ERROR_ACCESS_DENIED)return 2;
 h=CreateFileW(v[2],GENERIC_WRITE,0,NULL,OPEN_EXISTING,0,NULL);
 if(h!=INVALID_HANDLE_VALUE||GetLastError()!=ERROR_ACCESS_DENIED)return 3;
 WSADATA data;
 if(WSAStartup(MAKEWORD(2,2),&data))return 4;
 SOCKET sock=socket(AF_INET,SOCK_STREAM,0);
 struct sockaddr_in dest={0};
 dest.sin_family=AF_INET;dest.sin_port=htons(_wtoi(v[4]));dest.sin_addr.s_addr=htonl(INADDR_LOOPBACK);
 if(sock==INVALID_SOCKET||connect(sock,(struct sockaddr*)&dest,sizeof(dest))==0)return 5;
 printf("loopback refusal %d\n",WSAGetLastError());
 closesocket(sock);
 h=CreateFileW(v[3],GENERIC_WRITE,0,NULL,CREATE_NEW,0,NULL);
 DWORD n;
 if(h==INVALID_HANDLE_VALUE||!WriteFile(h,"ok",2,&n,NULL)||n!=2)return 6;
 CloseHandle(h);
 ACTCTXW act={sizeof(act)};
 act.lpSource=v[0];
 HANDLE ctx=CreateActCtxW(&act);
 printf("standalone manifest status %lu\n",ctx==INVALID_HANDLE_VALUE?GetLastError():0);
 if(ctx!=INVALID_HANDLE_VALUE)ReleaseActCtx(ctx);
 return 0;
}
