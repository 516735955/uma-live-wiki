// Read one local recording path per line. Link against libsndfile and libm.
// Output basename, sample rate, peak, clipped run, frame count and quiet intervals.
#include <stdio.h>
#include <stdint.h>
#include <stdlib.h>
#include <math.h>
#include <string.h>
typedef struct { int64_t frames; int rate,channels,format,sections,seekable;} Info;
extern void *sf_open(const char*,int,Info*);
extern int64_t sf_readf_float(void*,float*,int64_t);
extern int sf_close(void*);
int main(){
 char path[1024];float x[16384],p[60000];
 while(fgets(path,sizeof path,stdin)){
 path[strcspn(path,"\n")]=0;
 Info i={0};void*h=sf_open(path,16,&i);if(!h)continue;
 int block=i.rate/100, n=0,total=0,maxclip=0,clip=0,l=0;float peak=0,hi=0,power=0;
 if(i.channels<1||i.channels>4||block<40){sf_close(h);continue;}
 while(n<60000&&(l=sf_readf_float(h,x,4096))>0){
 for(int j=0;j<l*i.channels&&n<60000;j+=i.channels){
 float a=fabsf(x[j]);if(a>peak)peak=a;
 clip=a>=.999?clip+1:0;if(clip>maxclip)maxclip=clip;
 power+=a*a;
 if(++total==block){p[n++]=power/block;if(p[n-1]>hi)hi=p[n-1];total=0;power=0;}
 }}
 sf_close(h);
 printf("%s %d %.4f %d %d",strrchr(path,'/')+1,i.rate,peak,maxclip,n);
 float gate=fmaxf(hi*0.0005f,0.000001f);
 int last=-1;
 for(int j=0;j<n;j++)if(p[j]>gate){
 if(last<0||j-last>9)printf(" %d,%d",last+1,j);
 last=j;
 }
 printf(" %d,%d\n",last+1,n);
 }
}
