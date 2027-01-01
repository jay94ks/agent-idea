#pragma once
#include "vk_live.hpp"
#include <wincodec.h>
#include <wrl/client.h>
#include <cmath>
#include <cstdlib>
#include <map>
#include <sstream>
#include <functional>
#include <limits>

namespace miner {
using Microsoft::WRL::ComPtr;
struct V {float x{},y{},z{};V operator+(V b)const{return{x+b.x,y+b.y,z+b.z};} V operator-(V b)const{return{x-b.x,y-b.y,z-b.z};} V operator*(float n)const{return{x*n,y*n,z*n};} V& operator+=(V b){return *this=*this+b;}};
inline float dot(V a,V b){return a.x*b.x+a.y*b.y+a.z*b.z;}
inline V cross(V a,V b){return{a.y*b.z-a.z*b.y,a.z*b.x-a.x*b.z,a.x*b.y-a.y*b.x};}
inline V unit(V a){return a*(1/std::sqrt(std::max(dot(a,a),1e-16f)));}
struct Color {float r,g,b,a=1;};
struct UV {float u,v;};
struct Region{int x{},y{},w{},h{};};
inline void hr(HRESULT r,const char* message){if(FAILED(r))throw std::runtime_error(std::string(message)+" HRESULT="+std::to_string(r));}
struct Atlas {
    static constexpr int side=2048;
    Bytes pixels=Bytes(side*side*4,0);
    ComPtr<IWICImagingFactory> factory;
    Atlas(){hr(CoCreateInstance(CLSID_WICImagingFactory,nullptr,CLSCTX_INPROC_SERVER,IID_PPV_ARGS(factory.GetAddressOf())),"WIC initialization");for(int y=0;y<3;++y)for(int x=0;x<3;++x)std::memset(&pixels[(y*side+x)*4],255,4);}
    static UV tex(Region r,float u,float v){return{(r.x+.5f+u*(r.w-1))/side,(r.y+.5f+v*(r.h-1))/side};}
    static UV white(){return tex({1,1,1,1},0,0);}
    void decode(const uint8_t* data,size_t count,Region r){
        ComPtr<IWICStream> stream;hr(factory->CreateStream(&stream),"WIC stream");hr(stream->InitializeFromMemory(const_cast<BYTE*>(data),DWORD(count)),"WIC image bytes");
        ComPtr<IWICBitmapDecoder> decoder;hr(factory->CreateDecoderFromStream(stream.Get(),nullptr,WICDecodeMetadataCacheOnLoad,&decoder),"WIC decode");
        ComPtr<IWICBitmapFrameDecode> frame;hr(decoder->GetFrame(0,&frame),"WIC frame");
        ComPtr<IWICBitmapScaler> scaler;hr(factory->CreateBitmapScaler(&scaler),"WIC scaler");hr(scaler->Initialize(frame.Get(),r.w,r.h,WICBitmapInterpolationModeFant),"WIC scale");
        ComPtr<IWICFormatConverter> conv;hr(factory->CreateFormatConverter(&conv),"WIC converter");hr(conv->Initialize(scaler.Get(),GUID_WICPixelFormat32bppRGBA,WICBitmapDitherTypeNone,nullptr,0,WICBitmapPaletteTypeCustom),"WIC RGBA");
        Bytes decoded(size_t(r.w)*r.h*4);hr(conv->CopyPixels(nullptr,r.w*4,UINT(decoded.size()),decoded.data()),"WIC pixels");
        for(int y=0;y<r.h;++y)std::memcpy(&pixels[((r.y+y)*side+r.x)*4],&decoded[size_t(y)*r.w*4],size_t(r.w)*4);
    }
    void picture(const fs::path& p,Region r){auto b=read(p);decode(b.data(),b.size(),r);}
};

// Small bounded JSON reader for the embedded glTF document, not a general glTF library.
struct J {
    std::map<std::string,J> fields;std::vector<J> items;std::string text;double number{};bool numeric=false;
    const J& operator[](const char* s)const{static const J empty;auto i=fields.find(s);return i==fields.end()?empty:i->second;}
    const J& at(size_t i)const{return items.at(i);}
    int i(int fallback=-1)const{if(!numeric)return fallback;if(number<std::numeric_limits<int>::min()||number>std::numeric_limits<int>::max()||std::floor(number)!=number)throw std::runtime_error("Invalid Luna GLB integer");return int(number);}
    float f(float fallback=0)const{return numeric?float(number):fallback;}
};
struct Parser {
    const char* p;
    void ws(){while(*p==' '||*p=='\t'||*p=='\r'||*p=='\n')++p;}
    bool eat(char c){ws();if(*p!=c)return false;++p;return true;}
    void need(char c){if(!eat(c))throw std::runtime_error("Malformed GLB JSON");}
    std::string quoted(){need('"');std::string s;while(*p&&*p!='"'){char c=*p++;if(c=='\\'){if(!*p)break;c=*p++;if(c=='u'){for(int i=0;i<4;++i){if(!*p)throw std::runtime_error("Invalid JSON escape");++p;}c='?';}}s+=c;}need('"');return s;}
    J parse(int depth=0){if(depth>100)throw std::runtime_error("GLB JSON nesting");ws();J j;
        if(eat('{')){if(!eat('}')){do{auto s=quoted();need(':');j.fields.emplace(s,parse(depth+1));}while(eat(','));need('}');}}
        else if(eat('[')){if(!eat(']')){do{j.items.push_back(parse(depth+1));}while(eat(','));need(']');}}
        else if(*p=='"')j.text=quoted();else if(!std::strncmp(p,"true",4))p+=4;else if(!std::strncmp(p,"false",5))p+=5;else if(!std::strncmp(p,"null",4))p+=4;
        else{char* end{};j.number=std::strtod(p,&end);if(end==p||!std::isfinite(j.number))throw std::runtime_error("Malformed GLB number");p=end;j.numeric=true;}return j;
    }
};
struct Mat {
    std::array<float,16> a{1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1};
    V apply(V v)const{return{a[0]*v.x+a[4]*v.y+a[8]*v.z+a[12],a[1]*v.x+a[5]*v.y+a[9]*v.z+a[13],a[2]*v.x+a[6]*v.y+a[10]*v.z+a[14]};}
    Mat operator*(const Mat& b)const{Mat m;for(int c=0;c<4;++c)for(int r=0;r<4;++r){m.a[c*4+r]=0;for(int k=0;k<4;++k)m.a[c*4+r]+=a[k*4+r]*b.a[c*4+k];}return m;}
};
inline Mat transform(const J& j){Mat m;if(j["matrix"].items.size()==16){for(int i=0;i<16;++i)m.a[i]=j["matrix"].at(i).f();return m;}
    const auto& q=j["rotation"].items;if(q.size()==4){float x=q[0].f(),y=q[1].f(),z=q[2].f(),w=q[3].f();m.a={1-2*(y*y+z*z),2*(x*y+z*w),2*(x*z-y*w),0,2*(x*y-z*w),1-2*(x*x+z*z),2*(y*z+x*w),0,2*(x*z+y*w),2*(y*z-x*w),1-2*(x*x+y*y),0,0,0,0,1};}
    const auto& s=j["scale"].items;if(s.size()==3)for(int i=0;i<3;++i)for(int k=0;k<3;++k)m.a[4*i+k]*=s[i].f();
    const auto& t=j["translation"].items;if(t.size()==3)for(int i=0;i<3;++i)m.a[12+i]=t[i].f();return m;
}
struct Point {V p;UV uv;};
struct Face {std::array<Point,3> v;Color c;};
struct GLB {
    J root;Bytes data;size_t bin{},len{};
    static uint32_t u32(const uint8_t* p){uint32_t n;std::memcpy(&n,p,4);return n;}
    explicit GLB(const fs::path& p):data(read(p)){
        if(data.size()<20||u32(data.data())!=0x46546c67||u32(data.data()+4)!=2||u32(data.data()+8)!=data.size())throw std::runtime_error("Invalid Luna GLB header");
        for(size_t k=12;k+8<=data.size();){size_t n=u32(&data[k]);auto type=u32(&data[k+4]);k+=8;if(n>data.size()-k)throw std::runtime_error("Invalid GLB chunk");
            if(type==0x4e4f534a){std::string text(reinterpret_cast<const char*>(&data[k]),n);root=Parser{text.c_str()}.parse();}
            if(type==0x004e4942){bin=k;len=n;}k+=n;}
        if(!bin||root["meshes"].items.empty())throw std::runtime_error("GLB geometry missing");
        if(root["asset"]["generator"].text!="StarlightMiner Luna bake v1"||!root["extensionsRequired"].items.empty()||!root["extensionsUsed"].items.empty()||root["buffers"].items.size()!=1)
            throw std::runtime_error("Luna requires the offline-converted GLB; rebuild miner_luna (do not stage the raw source)");
    }
    struct Span {const uint8_t* p;size_t n;};
    Span span(int k)const{const auto& j=root["bufferViews"].at(k);size_t o=j["byteOffset"].i(0),n=j["byteLength"].i();if(j["buffer"].i(0)!=0||o>len||n>len-o)throw std::runtime_error("Invalid GLB bufferView");return{data.data()+bin+o,n};}
    const J& accessor(int k)const{return root["accessors"].at(k);}
    float scalar(int k,int index,int component,int width,bool normalized=false)const{
        const auto& a=accessor(k);int bv=a["bufferView"].i(),type=a["componentType"].i();auto v=span(bv);size_t size=type==5126||type==5125?4:type==5123?2:type==5121?1:0;
        if(!size||index<0||index>=a["count"].i()||component<0||component>=width)throw std::runtime_error("Unsupported GLB accessor");
        int strideValue=root["bufferViews"].at(bv)["byteStride"].i(int(size)*width),offset=a["byteOffset"].i(0);
        if(strideValue<int(size)*width||offset<0||size_t(offset)>v.n)throw std::runtime_error("Invalid GLB accessor layout");
        size_t off=size_t(offset)+size_t(strideValue)*index+component*size;
        if(off>v.n||size>v.n-off)throw std::runtime_error("GLB accessor out of range");
        auto p=v.p+off;if(type==5126){float n;std::memcpy(&n,p,4);if(!std::isfinite(n)||std::abs(n)>1e6f)throw std::runtime_error("Invalid Luna float attribute");return n;}if(type==5125){auto n=u32(p);if(n>=4049)throw std::runtime_error("Luna index out of range");return float(n);}
        if(type==5123){uint16_t n;std::memcpy(&n,p,2);return normalized?n/65535.f:float(n);}return normalized?*p/255.f:float(*p);
    }
};
inline std::vector<Face> luna(const fs::path& path,Atlas& a,std::ofstream& log){
    GLB gl(path);auto& nodes=gl.root["nodes"].items;std::vector<Mat> world(nodes.size());std::vector<int> parent(nodes.size(),-1);
    if(nodes.size()!=1||nodes.front()["mesh"].i()!=0||!nodes.front()["children"].items.empty()||nodes.front()["skin"].i()>=0||gl.root["meshes"].items.size()!=1)
        throw std::runtime_error("Invalid baked Luna scene");
    for(size_t i=0;i<nodes.size();++i)for(const auto& c:nodes[i]["children"].items)parent.at(c.i())=int(i);
    std::function<Mat(int,int)> matrix=[&](int i,int depth){if(depth>100)throw std::runtime_error("Cyclic GLB nodes");auto m=transform(nodes.at(i));return parent.at(i)<0?m:matrix(parent[i],depth+1)*m;};
    for(size_t i=0;i<nodes.size();++i)world[i]=matrix(int(i),0);
    std::map<int,Region> textures;std::vector<Face> faces;V low{1e9f,1e9f,1e9f},high=low*-1;int vertices=0,indices=0;
    for(size_t n=0;n<nodes.size();++n){int mi=nodes[n]["mesh"].i();if(mi<0)continue;
        std::vector<Mat> skin;int si=nodes[n]["skin"].i();if(si>=0){const auto& s=gl.root["skins"].at(si);int bind=s["inverseBindMatrices"].i();int i=0;for(const auto& joint:s["joints"].items){Mat inv;if(bind>=0)for(int k=0;k<16;++k)inv.a[k]=gl.scalar(bind,i,k,16);skin.push_back(world.at(joint.i())*inv);++i;}}
        for(auto& prim:gl.root["meshes"].at(mi)["primitives"].items){if(prim["mode"].i(4)!=4)continue;
            auto& at=prim["attributes"];int pos=at["POSITION"].i(),uv=at["TEXCOORD_0"].i(),ids=at["JOINTS_0"].i(),weights=at["WEIGHTS_0"].i(),idx=prim["indices"].i();
            int count=gl.accessor(pos)["count"].i(),ic=idx<0?count:gl.accessor(idx)["count"].i();
            int normal=at["NORMAL"].i();
            if(count<=0||count>4049-vertices||ic<=0||ic>16281-indices||ic%3||idx<0||
               gl.accessor(idx)["type"].text!="SCALAR"||gl.accessor(idx)["componentType"].i()!=5125)
                throw std::runtime_error("Invalid baked Luna topology");
            const auto floatAttr=[&](int id,const char* type){return id>=0&&gl.accessor(id)["count"].i()==count&&gl.accessor(id)["type"].text==type&&gl.accessor(id)["componentType"].i()==5126;};
            if(!floatAttr(pos,"VEC3")||!floatAttr(normal,"VEC3")||!floatAttr(uv,"VEC2")||ids>=0||weights>=0)
                throw std::runtime_error("Invalid baked Luna vertex layout");
            vertices+=count;indices+=ic;
            Color color{1,1,1};Region r{};int material=prim["material"].i();if(material>=0){const auto& m=gl.root["materials"].at(material)["pbrMetallicRoughness"];auto& f=m["baseColorFactor"].items;if(f.size()==4)color={f[0].f(),f[1].f(),f[2].f(),f[3].f()};int t=m["baseColorTexture"]["index"].i();
                if(t>=0&&uv>=0){int image=gl.root["textures"].at(t)["source"].i();auto found=textures.find(image);if(found==textures.end()){int slot=int(textures.size());if(slot>=4)throw std::runtime_error("Luna atlas exceeds four embedded textures");Region place{1024+(slot%2)*512,1024+(slot/2)*512,512,512};const auto& img=gl.root["images"].at(image);auto v=gl.span(img["bufferView"].i());if(img["mimeType"].text!="image/jpeg"||v.n<4||v.p[0]!=255||v.p[1]!=216||v.p[v.n-2]!=255||v.p[v.n-1]!=217)throw std::runtime_error("Invalid baked Luna JPEG");a.decode(v.p,v.n,place);found=textures.emplace(image,place).first;}r=found->second;}}
            if(!r.w||!std::isfinite(color.r)||!std::isfinite(color.g)||!std::isfinite(color.b)||!std::isfinite(color.a))throw std::runtime_error("Invalid baked Luna material");
            std::vector<Point> points(size_t(count),Point{});
            for(int i=0;i<count;++i){V q{gl.scalar(pos,i,0,3),gl.scalar(pos,i,1,3),gl.scalar(pos,i,2,3)},v=world[n].apply(q);
                V normalValue{gl.scalar(normal,i,0,3),gl.scalar(normal,i,1,3),gl.scalar(normal,i,2,3)};if(std::abs(dot(normalValue,normalValue)-1.f)>1e-3f)throw std::runtime_error("Invalid baked Luna normal");
                if(!skin.empty()&&ids>=0&&weights>=0){V b{};float sum=0;for(int k=0;k<4;++k){float w=gl.scalar(weights,i,k,4,true);if(w>0){b+=skin.at(size_t(gl.scalar(ids,i,k,4))).apply(q)*w;sum+=w;}}if(sum>0)v=b*(1/sum);}
                UV tex=Atlas::white();if(r.w)tex=Atlas::tex(r,std::clamp(gl.scalar(uv,i,0,2,true),0.f,1.f),std::clamp(gl.scalar(uv,i,1,2,true),0.f,1.f));points[i]={v,tex};
                low={std::min(low.x,v.x),std::min(low.y,v.y),std::min(low.z,v.z)};high={std::max(high.x,v.x),std::max(high.y,v.y),std::max(high.z,v.z)};
            }
            for(int i=0;i+2<ic;i+=3){Face f{};f.c=color;for(int k=0;k<3;++k){auto id=size_t(gl.scalar(idx,i+k,0,1));if(id>=points.size())throw std::runtime_error("Luna index out of primitive range");f.v[k]=points[id];}faces.push_back(f);}
        }
    }
    if(vertices!=4049||indices!=16281||faces.size()!=5427||!(high.y>low.y)||textures.empty())throw std::runtime_error("Baked Luna did not yield 4049 vertices, 16281 indices, 5427 triangles and JPEG color");
    auto center=(low+high)*.5f;center.y=low.y;float scale=1.18f/(high.y-low.y);for(auto& f:faces)for(auto& v:f.v)v.p=(v.p-center)*scale;
    log<<"Luna loaded: vertices="<<vertices<<" indices="<<indices<<" triangles="<<faces.size()<<" embedded base color JPEGs="<<textures.size()<<std::endl;return faces;
}

// Clip the actual textured exterior into a 2 x 4 x 2 uniform grid. Each
// internal plane closes with a red angular contour fan (approximate for holes).
struct Chunk {V center;std::vector<Face> faces;};
inline float axis(V p,int k){return k==0?p.x:k==1?p.y:p.z;}
inline Point between(Point a,Point b,float t){return{a.p+(b.p-a.p)*t,{a.uv.u+(b.uv.u-a.uv.u)*t,a.uv.v+(b.uv.v-a.uv.v)*t}};}
inline std::vector<Chunk> split(const std::vector<Face>& mesh){
    V lo{0,0,0},hi{0,0,0};for(auto& f:mesh)for(auto q:f.v){auto p=q.p;lo={std::min(lo.x,p.x),std::min(lo.y,p.y),std::min(lo.z,p.z)};hi={std::max(hi.x,p.x),std::max(hi.y,p.y),std::max(hi.z,p.z)};}
    std::vector<Chunk> out;
    for(int y=0;y<4;++y)for(int z=0;z<2;++z)for(int x=0;x<2;++x){
        int indices[]={x,y,z}, divisions[]={2,4,2};float bound[6]{};bool inner[6]{};
        for(int k=0;k<3;++k){float a=axis(lo,k),d=(axis(hi,k)-a)/divisions[k];bound[k*2]=a+d*indices[k];bound[k*2+1]=a+d*(indices[k]+1);inner[k*2]=indices[k]>0;inner[k*2+1]=indices[k]+1<divisions[k];}
        Chunk part{{(bound[0]+bound[1])*.5f,(bound[2]+bound[3])*.5f,(bound[4]+bound[5])*.5f},{}};std::vector<V> edge[6];
        for(auto& f:mesh){std::vector<Point> p(f.v.begin(),f.v.end());for(int plane=0;plane<6&&!p.empty();++plane){if(!inner[plane])continue;std::vector<Point> next;auto distance=[&](Point a){return (axis(a.p,plane/2)-bound[plane])*(plane%2?-1.f:1.f);};
                auto prev=p.back();float dp=distance(prev);for(auto v:p){float dv=distance(v);if((dp>=0)!=(dv>=0))next.push_back(between(prev,v,dp/(dp-dv)));if(dv>=0)next.push_back(v);prev=v;dp=dv;}p=std::move(next);}
            for(size_t i=1;i+1<p.size();++i)part.faces.push_back({{p[0],p[i],p[i+1]},f.c});
            if(p.size()>=3)for(auto v:p)for(int k=0;k<6;++k)if(inner[k]&&std::abs(axis(v.p,k/2)-bound[k])<1e-6f)edge[k].push_back(v.p);
        }
        if(part.faces.empty())continue;
        for(int k=0;k<6;++k){auto& e=edge[k];if(e.size()<3)continue;V center{};for(auto v:e)center+=v;center=center*(1.f/float(e.size()));int u=(k/2+1)%3,v=(k/2+2)%3;
            auto angle=[&](V p){return std::atan2(axis(p-center,v),axis(p-center,u));};std::sort(e.begin(),e.end(),[&](V a,V b){return angle(a)<angle(b);});
            e.erase(std::unique(e.begin(),e.end(),[](V a,V b){return dot(a-b,a-b)<1e-10f;}),e.end());if(e.size()<3)continue;
            for(size_t i=0;i<e.size();++i){V a=e[i],b=e[(i+1)%e.size()];if(!(k%2))std::swap(a,b);auto w=Atlas::white();part.faces.push_back({{{{center,w},{a,w},{b,w}}},{.92f,.025f,.072f,1}});}}
        for(auto& f:part.faces)for(auto& v:f.v)v.p=v.p-part.center;out.push_back(std::move(part));
    }
    return out;
}
}