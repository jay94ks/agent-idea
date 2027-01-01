#include "game.hpp"
#include <windowsx.h>
#include <shellapi.h>
#include <chrono>

namespace miner {
constexpr Region ruins{0,24,1024,682},portrait{0,712,282,423};
constexpr Color ice{.66f,.86f,1},ink{.024f,.048f,.105f},gold{1,.64f,.21f},light{.9f,.96f,1};
struct Font {
    std::map<wchar_t,Region> glyph;
    void build(Atlas& atlas){
        const std::wstring alphabet=L"별빛 지뢰찾기 탐사 파트너 루나 남은 시간 초급 중고 다시 시작 왼쪽 열기 오른쪽 깃발 안전한 칸 선택하세요 이동 성공 모든 을 었 어 폭 실패 첫 수R0123456789 /:+-!?·";
        BITMAPINFO info{};info.bmiHeader.biSize=sizeof(BITMAPINFOHEADER);info.bmiHeader.biWidth=48;info.bmiHeader.biHeight=-48;info.bmiHeader.biPlanes=1;info.bmiHeader.biBitCount=32;info.bmiHeader.biCompression=BI_RGB;
        HDC dc=CreateCompatibleDC(nullptr);void* bits{};HBITMAP bmp=dc?CreateDIBSection(dc,&info,DIB_RGB_COLORS,&bits,nullptr,0):nullptr;
        HFONT font=CreateFontW(-34,0,0,0,FW_SEMIBOLD,FALSE,FALSE,FALSE,DEFAULT_CHARSET,OUT_DEFAULT_PRECIS,CLIP_DEFAULT_PRECIS,ANTIALIASED_QUALITY,DEFAULT_PITCH,L"Malgun Gothic");
        if(!dc||!bmp||!font){if(font)DeleteObject(font);if(bmp)DeleteObject(bmp);if(dc)DeleteDC(dc);throw std::runtime_error("Cannot create Korean font atlas");}
        auto ob=SelectObject(dc,bmp),of=SelectObject(dc,font);SetTextColor(dc,RGB(255,255,255));SetBkMode(dc,TRANSPARENT);
        for(wchar_t c:alphabet){if(c==L' '||glyph.count(c))continue;int i=int(glyph.size());Region r{1024+i%21*48,i/21*48,48,48};
            RECT box{0,0,48,48};PatBlt(dc,0,0,48,48,BLACKNESS);DrawTextW(dc,&c,1,&box,DT_CENTER|DT_VCENTER|DT_SINGLELINE|DT_NOPREFIX);GdiFlush();auto p=static_cast<uint8_t*>(bits);
            for(int y=0;y<48;++y)for(int x=0;x<48;++x){auto j=((r.y+y)*Atlas::side+r.x+x)*4;atlas.pixels[j]=atlas.pixels[j+1]=atlas.pixels[j+2]=255;atlas.pixels[j+3]=p[(y*48+x)*4];}glyph.emplace(c,r);}
        SelectObject(dc,of);SelectObject(dc,ob);DeleteObject(font);DeleteObject(bmp);DeleteDC(dc);
    }
};
struct Rect {float x,y,w,h;bool contains(float a,float b)const{return a>=x&&a<x+w&&b>=y&&b<y+h;}};
constexpr int topHud=112,bottomHud=71;
struct Camera {
    float w{},h{},scale{},cx{},cy{};V right=unit({1,0,-.18f}),forward=unit({.18f,0,1});
    void fit(float W,float H,const Board& b){w=W;h=H;cx=w*.5f;cy=(h+42)*.5f;scale=std::min((w-50)/(right.x*b.l.w-right.z*b.l.h),(h-218)/(.67f*(forward.x*b.l.w+forward.z*b.l.h)+.8f));scale=std::max(scale,4.f);}
    float vertical(V a)const{return dot(a,forward)*.67f-a.y*.74236f;}
    void impact(const Play& g,float lunaRadius,const std::vector<float>& radii){
        if(g.board.end!=End::lost||g.board.hit<0)return;
        V focus=g.board.point(g.board.hit)+V{0,.58f,0};
        float room=std::max(1.f,h-topHud-bottomHud),middle=topHud+room*.53f;
        // The axes are orthonormal: a rotating chunk's local bounding sphere
        // projects to the same radius at every angle. Include spare trail room.
        float rx=lunaRadius+.22f,ry=rx;
        for(size_t i=0;i<g.pieces.size();++i){V d=g.pieces[i].p-focus;float r=radii[i]+.22f;
            rx=std::max(rx,std::abs(dot(d,right))+r);ry=std::max(ry,std::abs(vertical(d))+r);}
        // Open the frame smoothly ahead of the fastest shard separation; the
        // real envelope still caps zoom in narrow or short resized views.
        float fly=eased((g.lossAge-breakupSeconds)/.58f);
        float wide=std::max(scale*1.12f,room*.26f);
        float desired=wide*(1.f-.26f*fly);
        float framed=std::min({desired,w*.46f/rx,room*.42f/ry});
        float blend=1.f-(1.f-eased(g.lossAge/breakupSeconds))*(1.f-eased(g.lossAge/hitStopSeconds)*.39f);
        // Interpolate projected focus, not the offset: any zoom is anchored
        // to Luna instead of sliding the hit toward a corner mid-transition.
        V before=screen(focus);
        scale+=(framed-scale)*blend;
        // The ordinary fit can project the crown into the HUD at large
        // extents. Enforce the safe envelope even on the loss trigger frame.
        scale=std::min({scale,w*.46f/rx,room*.42f/ry});
        float x=std::clamp(before.x+(w*.5f-before.x)*blend,rx*scale,w-rx*scale);
        float y=std::clamp(before.y+(middle-before.y)*blend,topHud+ry*scale,topHud+room-ry*scale);
        cx=x-dot(focus,right)*scale;
        cy=y-vertical(focus)*scale;
    }
    V screen(V a)const{float t=dot(a,forward);return{cx+dot(a,right)*scale,cy+vertical(a)*scale,.5f-(t*.74236f+a.y*.67f)*.013f};}
    int pick(float x,float y,const Board& b)const{V a=right*((x-cx)/scale)+forward*((y-cy)/(.67f*scale));int c=int(std::floor(a.x+b.l.w*.5f)),r=int(std::floor(a.z+b.l.h*.5f));return c>=0&&c<b.l.w&&r>=0&&r<b.l.h?r*b.l.w+c:-1;}
};
void impactSelfTest(){
    auto check=[](bool ok,const char* why){if(!ok)throw std::runtime_error(why);};
    // Synthetic single chunk exercises timing without COM, Vulkan or assets.
    std::vector<Chunk> parts(1);Face face{};face.v[0].p={-.1f,0,0};face.v[1].p={.1f,0,0};face.v[2].p={0,.1f,0};parts[0].faces.push_back(face);
    const std::vector<float> radii{.1f};
    for(int level=0;level<3;++level){Play g;g.smoke=true;g.reset(level);int first=(g.board.l.h/2)*g.board.l.w+g.board.l.w/2;
        g.board.reveal(first);check(g.board.cells[0].mine,"impact smoke mine");g.rover=g.board.point(0);g.choose(0);g.update(.04f,parts);
        check(g.board.hit==0&&g.lossAge==0&&g.pieces.empty(),"impact starts at zero");
        Camera cam;cam.fit(3840,2160,g.board);cam.impact(g,.80f,radii);
        V onset=cam.screen(g.rover+V{0,.58f,0});float onsetR=.80f*cam.scale;
        check(onset.y-onsetR>=topHud&&onset.x-onsetR>=0,"loss onset safe envelope");
        cam.fit(1180,840,g.board);float initialX=cam.screen(g.rover).x;
        g.update(.05f,parts);g.update(.05f,parts);cam.impact(g,.80f,radii);
        check(g.pieces.empty()&&g.carry==0&&cam.screen(g.rover).x>initialX,"hit-stop and independent camera");
        for(int i=0;i<3;++i)g.update(.05f,parts);
        check(g.pieces.size()==1&&g.pieces[0].p.y>0,"fixed-step breakup");
        for(int hit:{0,g.board.l.w-1,(g.board.l.h-1)*g.board.l.w,int(g.board.cells.size())-1,first}){
            g.board.hit=hit;g.pieces[0].p=g.board.point(hit)+V{.8f,1.1f,-.6f};
            for(auto size:{V{670,460,0},V{1180,840,0},V{900,1050,0}}){cam.fit(size.x,size.y,g.board);cam.impact(g,.80f,radii);
                V focus=cam.screen(g.board.point(hit)+V{0,.58f,0}),sample=cam.screen(g.board.point(hit));V shard=cam.screen(g.pieces[0].p);float r=radii[0]*cam.scale;
                check(std::abs(focus.x-size.x*.5f)<.02f&&focus.y>topHud&&focus.y<size.y-bottomHud,"impact framing");
                check(shard.x-r>0&&shard.x+r<size.x&&shard.y-r>topHud&&shard.y+r<size.y-bottomHud,"chunk safe envelope");
                check(cam.pick(sample.x,sample.y,g.board)==hit,"camera inverse");}}
        g.reset(level);cam.fit(1180,840,g.board);auto before=cam.screen(g.board.point(0));cam.impact(g,.80f,radii);auto after=cam.screen(g.board.point(0));
        check(g.lossAge==0&&g.carry==0&&g.pieces.empty()&&before.x==after.x&&before.y==after.y,"impact retry reset");}
}
struct Scene {
    Camera cam;Font font;std::vector<Vertex> v;uint32_t bg{},solid{},hud{};std::array<Rect,4> buttons{};
    uint32_t effectsEnd{};float lunaRadius{};std::vector<float> chunkRadii;
    void measure(const std::vector<Face>& mesh,const std::vector<Chunk>& chunks){
        auto radius=[](const std::vector<Face>& faces,V origin){float r2=0;for(auto& f:faces)for(auto& q:f.v){V d=q.p-origin;r2=std::max(r2,dot(d,d));}return std::sqrt(r2);};
        lunaRadius=radius(mesh,{0,.568f,0});chunkRadii.clear();for(auto& c:chunks)chunkRadii.push_back(radius(c.faces,{}));
    }
    void vertex(V p,Color c,UV uv){v.push_back({p.x*2/cam.w-1,p.y*2/cam.h-1,p.z,c.r,c.g,c.b,c.a,uv.u,uv.v});}
    void triangle(V a,V b,V c,Color col){auto uv=Atlas::white();vertex(a,col,uv);vertex(b,col,uv);vertex(c,col,uv);}
    void quad(V a,V b,V c,V d,Color col,Region r={1,1,1,1}){auto q=Atlas::tex(r,0,0),s=Atlas::tex(r,1,0),t=Atlas::tex(r,1,1),u=Atlas::tex(r,0,1);vertex(a,col,q);vertex(b,col,s);vertex(c,col,t);vertex(a,col,q);vertex(c,col,t);vertex(d,col,u);}
    void panel(Rect r,Color c,Region tex={1,1,1,1}){quad({r.x,r.y,0},{r.x+r.w,r.y,0},{r.x+r.w,r.y+r.h,0},{r.x,r.y+r.h,0},c,tex);}
    void label(std::wstring s,float x,float y,float size,Color c,bool center=false){auto advance=[&](wchar_t a){return size*(a==L' '?.42f:a<128?.65f:.96f);};if(center)for(auto a:s)x-=advance(a)*.5f;for(auto a:s){auto g=font.glyph.find(a);if(g!=font.glyph.end())panel({x+(advance(a)-size*1.24f)*.5f,y-size*.62f,size*1.24f,size*1.24f},c,g->second);x+=advance(a);}}
    void world(V a,V b,V c,V d,Color col){quad(cam.screen(a),cam.screen(b),cam.screen(c),cam.screen(d),col);}
    void floor(V p,float rx,float rz,Color c){world(p+V{-rx,0,-rz},p+V{rx,0,-rz},p+V{rx,0,rz},p+V{-rx,0,rz},c);}
    void tile(V p,Color c){float s=.474f;V a=p+V{-s,0,-s},b=p+V{s,0,-s},d=p+V{-s,0,s},e=p+V{s,0,s},drop{0,-.235f,0};
        world(d,e,e+drop,d+drop,{c.r*.40f,c.g*.42f,c.b*.55f});world(b,e,e+drop,b+drop,{c.r*.56f,c.g*.53f,c.b*.68f});world(a,d,d+drop,a+drop,{c.r*.56f,c.g*.53f,c.b*.68f});floor(p,s,s,c);floor(p+V{0,.003f,0},s*.88f,s*.88f,{c.r*.82f,c.g*.83f,c.b*.9f});}
    void model(const std::vector<Face>& faces,V p,V ang,const Play& g){V sun=unit({-.55f,.8f,.5f}),view=cam.forward*.74236f+V{0,.67f,0};float co=std::cos(ang.x),si=std::sin(ang.x),cr=std::cos(ang.z),sr=std::sin(ang.z),cy=std::cos(ang.y),sy=std::sin(ang.y);
        auto rotate=[&](V a){a={a.x,co*a.y-si*a.z,si*a.y+co*a.z};a={cr*a.x-sr*a.y,sr*a.x+cr*a.y,a.z};return V{cy*a.x+sy*a.z,a.y,cy*a.z-sy*a.x};};
        float pulse=g.board.end==End::lost?.70f*(1.f-eased(g.lossAge/.82f)):0.f;
        for(auto& f:faces){V a=rotate(f.v[0].p),b=rotate(f.v[1].p),c=rotate(f.v[2].p),n=unit(cross(b-a,c-a));
            V center=p+(a+b+c)*(1.f/3.f),delta=g.rover+V{0,.26f,0}-center;
            float warm=pulse*(.22f+.78f*std::max(0.f,dot(n,unit(delta))))/(1.f+dot(delta,delta)*1.35f);
            float key=.35f+.82f*std::max(0.f,dot(n,sun));float edge=1.f-std::min(1.f,std::abs(dot(n,view)));float rim=.21f*edge*edge;
            Color color{f.c.r*(key+warm)+rim*.26f,f.c.g*(key+warm*.36f)+rim*.52f,f.c.b*(key+.12f+warm*.1f)+rim*.77f,1};
            vertex(cam.screen(a+p),color,f.v[0].uv);vertex(cam.screen(b+p),color,f.v[1].uv);vertex(cam.screen(c+p),color,f.v[2].uv);}
    }
    // This screen-aligned billboard preserves its projected world depth.
    void star(V p,float r,Color c){for(int i=0;i<8;++i){float a=i*pi*.25f,b=(i+1)*pi*.25f,ra=i%2?r*.28f:r,rb=i%2?r:r*.28f;triangle(p,p+V{std::cos(a)*ra,std::sin(a)*ra,0},p+V{std::cos(b)*rb,std::sin(b)*rb,0},c);}}
    void effect(const Play& g){if(g.board.end!=End::lost)return;float t=g.lossAge,s=cam.scale;auto p=cam.screen(g.rover+V{0,.04f,0});
        if(t<hitStopSeconds){float a=1.f-eased(t/hitStopSeconds);star(p,s*.36f,{1,.33f,.06f,a*.64f});star(p,s*.15f,{1,.94f,.76f,a});}
        auto wave=[&](float age,float life,float speed,Color c){if(age<0||age>=life)return;float phase=age/life,r=.18f+age*speed,width=.025f+.11f*(1.f-phase);c.a*=1.f-eased(phase);
            for(int i=0;i<64;++i){float a=i*2*pi/64,b=(i+1)*2*pi/64;auto f=[&](float angle,float d){return cam.screen(g.rover+V{std::cos(angle)*d,.055f,std::sin(angle)*d});};
                Color glow=c;glow.a*=.23f;quad(f(a,r-width),f(b,r-width),f(b,r+2*width),f(a,r+2*width),glow);quad(f(a,r),f(b,r),f(b,r+width*.55f),f(a,r+width*.55f),c);}};
        wave(t-.09f,.73f,5.7f,{1,.58f,.21f,.65f});wave(t-.19f,.88f,3.7f,{.41f,.67f,1,.36f});
        for(int i=0;i<26;++i){float q=t-breakupSeconds-i%4*.038f,life=.48f+(i%7)*.09f;if(q<0||q>=life)continue;
            float a=i*2.39996f,spd=1.35f+i%8*.22f;V d{std::cos(a)*spd,0,std::sin(a)*spd};float alpha=(1.f-eased(q/life))*eased(q/.06f);
            auto path=[&](float age){return cam.screen(g.rover+d*age+V{0,std::max(.08f,.16f+age*(1.7f+i%6*.29f)-3.5f*age*age),0});};
            for(int j=5;j>0;--j){float age=q-.026f*j;if(age<=0)continue;float fade=1.f-j/6.f;star(path(age),s*(.025f+.027f*fade),{1,.37f+.27f*fade,.14f,alpha*fade*.48f});}
            star(path(q),s*(i%3==0?.085f:.054f),{1,.83f,.44f,alpha*.83f});}
    }
    void render(float w,float h,const Play& game,const std::vector<Face>& lunaMesh,const std::vector<Chunk>& chunks){
        v.clear();auto& b=game.board;cam.fit(w,h,b);float digitsScale=cam.scale;cam.impact(game,lunaRadius,chunkRadii);
        panel({0,0,w,h},{.21f,.24f,.41f},ruins);panel({0,0,w,h},{.009f,.016f,.052f,.54f});bg=uint32_t(v.size());
        floor({0,-.25f,0},b.l.w*.5f+.09f,b.l.h*.5f+.09f,{.029f,.047f,.124f});
        for(int i=0;i<int(b.cells.size());++i){const auto& c=b.cells[i];bool hit=i==b.hit;Color color=hit?Color{.8f,.12f,.084f}:c.open?Color{.23f,.39f,.51f}:Color{.07f,.16f,.30f};if(!c.open&&((i%b.l.w+i/b.l.w)&1))color.b+=.055f;if(i==game.hover&&b.end==End::playing)color={.16f,.43f,.53f};if(i==game.target)color={.55f,.43f,.20f};tile(b.point(i),color);}
        if(game.pieces.empty()){float bob=game.target>=0?.055f*std::abs(std::sin(game.step)):0;floor(game.rover+V{0,.008f,0},.25f,.21f,{.033f,.066f,.12f});model(lunaMesh,game.rover+V{0,.012f+bob,0},{0,game.yaw,game.target>=0?.08f*std::sin(game.step):0},game);}
        else for(size_t i=0;i<game.pieces.size();++i)model(chunks[i].faces,game.pieces[i].p,game.pieces[i].angle,game);
        solid=uint32_t(v.size());effect(game);effectsEnd=uint32_t(v.size());
        Color digits[]={{1,1,1},{.66f,.92f,1},{.62f,1,.69f},{1,.59f,.47f},{.89f,.67f,1},{1,.77f,.38f},{.47f,1,1},{1,.7f,.9f},{1,1,.74f}};
        for(int i=0;i<int(b.cells.size());++i){auto& c=b.cells[i];auto p=cam.screen(b.point(i));float size=std::clamp(std::min(cam.scale,digitsScale)*.55f,11.f,27.f);
            if(c.open&&c.adjacentMines){panel({p.x-size*.34f,p.y-size*.36f,size*.68f,size*.74f},{.015f,.047f,.087f,.87f});label(std::to_wstring(c.adjacentMines),p.x,p.y,size,digits[c.adjacentMines],true);}
            else if(c.flag){panel({p.x-size*.22f,p.y-size*.42f,2.f,size*.78f},gold);triangle(p+V{-size*.2f,-size*.43f,0},p+V{size*.39f,-size*.27f,0},p+V{-size*.2f,-size*.09f,0},{1,.43f,.39f});}
            else if(b.end==End::lost&&c.mine)star(p,size*.24f,i==b.hit?gold:Color{.93f,.49f,.54f,.84f});}
        hud=uint32_t(v.size());panel({0,0,w,float(topHud)},{.013f,.023f,.066f,.96f});panel({0,111,w,1},{.12f,.26f,.43f,1});
        panel({17,11,60,90},{1,1,1},portrait);label(L"별빛 지뢰찾기",89,29,27,light);label(L"탐사 파트너 루나",90,62,16,ice);
        label(L"남은 지뢰  "+std::to_wstring(b.l.mines-b.flags),w-206,27,20,gold);label(L"시간  "+std::to_wstring(int(game.clock))+L" 초",w-206,60,19,ice);
        const wchar_t* names[]={L"초급",L"중급",L"고급",L"다시 시작"};float bw=68,x=w*.5f-153;
        for(int i=0;i<4;++i){float width=i==3?98:bw;buttons[i]={x,77,width,27};panel(buttons[i],i==game.level?Color{.13f,.36f,.50f}:i==3?Color{.29f,.20f,.10f}:Color{.056f,.11f,.23f});label(names[i],x+width*.5f,90,17,i==3?gold:light,true);x+=width+6;}
        panel({0,h-70,w,70},{.012f,.023f,.061f,.96f});panel({0,h-71,w,1},{.15f,.27f,.45f});
        std::wstring status=b.end==End::lost?L"지뢰 폭발! 다시 시작":b.end==End::won?L"탐사 성공! 모든 안전한 칸을 열었어요":game.target>=0?L"루나 이동 중":b.armed?L"안전한 칸 "+std::to_wstring(b.opened)+L" / "+std::to_wstring(int(b.cells.size())-b.l.mines):L"첫 칸을 선택하세요";
        label(status,w*.5f,h-45,23,b.end==End::lost?gold:ice,true);label(L"왼쪽: 열기     오른쪽: 깃발     R: 다시 시작",w*.5f,h-18,16,light,true);
    }
};
struct App{Play game;Scene scene;bool resized=true,quit=false,ready=false;int mouseX=-1,mouseY=-1;
    void reset(int level){game.reset(level);ready=false;}};
LRESULT CALLBACK wndProc(HWND h,UINT m,WPARAM w,LPARAM l){
    if(m==WM_NCCREATE){auto* c=reinterpret_cast<CREATESTRUCTW*>(l);SetWindowLongPtrW(h,GWLP_USERDATA,reinterpret_cast<LONG_PTR>(c->lpCreateParams));}
    auto* a=reinterpret_cast<App*>(GetWindowLongPtrW(h,GWLP_USERDATA));if(!a)return DefWindowProcW(h,m,w,l);
    switch(m){case WM_CLOSE:a->quit=true;return 0;case WM_DESTROY:PostQuitMessage(0);return 0;
    case WM_SIZE:a->resized=true;a->ready=false;return 0;case WM_ERASEBKGND:return 1;
    case WM_GETMINMAXINFO:{auto* p=reinterpret_cast<MINMAXINFO*>(l);p->ptMinTrackSize={688,500};return 0;}
    case WM_MOUSEMOVE:{a->mouseX=GET_X_LPARAM(l);a->mouseY=GET_Y_LPARAM(l);TRACKMOUSEEVENT e{sizeof(e),TME_LEAVE,h,0};TrackMouseEvent(&e);return 0;}
    case WM_MOUSELEAVE:a->mouseX=a->mouseY=-1;return 0;
    case WM_KEYDOWN:if(w=='R')a->reset(a->game.level);else if(w>='1'&&w<='3')a->reset(int(w-'1'));else if(w==VK_ESCAPE)a->quit=true;return 0;
    case WM_LBUTTONDOWN:case WM_RBUTTONDOWN:if(a->ready){float x=float(GET_X_LPARAM(l)),y=float(GET_Y_LPARAM(l));if(m==WM_LBUTTONDOWN)for(int i=0;i<4;++i)if(a->scene.buttons[i].contains(x,y)){a->reset(i==3?a->game.level:i);return 0;}
            if(a->game.board.end!=End::playing)return 0;
            int id=y>=topHud&&y<a->scene.cam.h-bottomHud?a->scene.cam.pick(x,y,a->game.board):-1;if(m==WM_RBUTTONDOWN)a->game.board.flag(id);else a->game.choose(id);}return 0;
    default:return DefWindowProcW(h,m,w,l);}
}
struct ComScope{ComScope(){hr(CoInitializeEx(nullptr,COINIT_APARTMENTTHREADED),"COM initialization");}~ComScope(){CoUninitialize();}};
struct WindowScope{HWND h;~WindowScope(){if(h)DestroyWindow(h);}};
fs::path exeAssets(){std::wstring p(32768,L'\0');DWORD n=GetModuleFileNameW(nullptr,p.data(),DWORD(p.size()));if(!n||n>=p.size())throw std::runtime_error("Cannot determine executable directory");p.resize(n);return fs::path(p).parent_path()/L"assets";}
std::ofstream openLog(){wchar_t temp[MAX_PATH+1]{};DWORD n=GetTempPathW(MAX_PATH,temp);if(n&&n<MAX_PATH)return std::ofstream(fs::path(temp)/L"StarlightMiner.log",std::ios::trunc);return {};}
}

int WINAPI wWinMain(HINSTANCE instance,HINSTANCE,PWSTR,int show){
    using namespace miner;
    auto log=openLog();bool rulesOnly=false;int argc=0;auto argv=CommandLineToArgvW(GetCommandLineW(),&argc);std::vector<std::wstring> args;
    if(argv){for(int i=1;i<argc;++i)args.emplace_back(argv[i]);LocalFree(argv);}rulesOnly=std::find(args.begin(),args.end(),L"--self-test")!=args.end();
    auto reportFailure=[&](HWND owner,const std::string& failure){
        log<<"FAIL: "<<failure<<std::endl;OutputDebugStringA(failure.c_str());
        if(!rulesOnly){
            std::wstring detail=owner?L"Vulkan 초기화에 실패했습니다.\n\n":L"";
            detail.append(failure.begin(),failure.end());detail+=L"\n\n%TEMP%\\StarlightMiner.log";
            MessageBoxW(owner,detail.c_str(),L"별빛 지뢰찾기 - 실행 오류",MB_ICONERROR|MB_OK);
        }
        return 1;
    };
    try{
        if(rulesOnly){selfTest();impactSelfTest();log<<"PASS: deterministic board rules, smoke layout and impact camera"<<std::endl;return 0;}
        log<<"StarlightMiner native Win32/Vulkan"<<std::endl;SetProcessDPIAware();ComScope com;App app;bool validation=false;
        app.game.seed=uint32_t(std::chrono::steady_clock::now().time_since_epoch().count());
        for(auto& a:args){if(a==L"--smoke"){app.game.smoke=true;}else if(a==L"--validation"){validation=true;}else if(a.rfind(L"--seed=",0)==0){app.game.seed=uint32_t(std::stoul(a.substr(7)));}else throw std::runtime_error("Unknown option; use --smoke, --seed=N, --validation or --self-test");}
        app.game.reset(0);auto assets=exeAssets();Atlas atlas;atlas.picture(assets/L"ruins-v3.png",ruins);atlas.picture(assets/L"luna-v3.png",portrait);auto mesh=luna(assets/L"luna.glb",atlas,log);auto chunks=split(mesh);if(chunks.empty())throw std::runtime_error("Luna fracture empty");log<<"Fracture pieces: "<<chunks.size()<<std::endl;app.scene.measure(mesh,chunks);app.scene.font.build(atlas);
        WNDCLASSEXW wc{sizeof(wc)};wc.hInstance=instance;wc.lpfnWndProc=wndProc;wc.lpszClassName=L"StarlightMinerVulkan";wc.hCursor=LoadCursorW(nullptr,IDC_ARROW);if(!RegisterClassExW(&wc))throw std::runtime_error("Cannot register Win32 window class");
        WindowScope win{CreateWindowExW(0,wc.lpszClassName,L"별빛 지뢰찾기  |  Vulkan",WS_OVERLAPPEDWINDOW,CW_USEDEFAULT,CW_USEDEFAULT,1180,840,nullptr,nullptr,instance,&app)};
        if(!win.h)throw std::runtime_error("Cannot create Win32 window");
        Vulkan vk(log);
        // Keep the owner alive until the modal call returns: destroying it
        // first posts WM_QUIT, which can interrupt the dialog's message loop.
        try{vk.init(instance,win.h,assets,atlas.pixels,Atlas::side,validation);}
        catch(const std::exception& e){return reportFailure(win.h,e.what());}
        catch(...){return reportFailure(win.h,"Unexpected native error");}
        ShowWindow(win.h,show);UpdateWindow(win.h);
        using Clock=std::chrono::steady_clock;auto last=Clock::now();
        while(!app.quit){MSG message;while(PeekMessageW(&message,nullptr,0,0,PM_REMOVE)){if(message.message==WM_QUIT){app.quit=true;break;}TranslateMessage(&message);DispatchMessageW(&message);}if(app.quit)break;
            RECT r{};GetClientRect(win.h,&r);if(IsIconic(win.h)||r.right<=0||r.bottom<=0){app.ready=false;WaitMessage();last=Clock::now();continue;}
            if(app.resized){vk.dirty=true;app.resized=false;}if(vk.dirty&&!vk.recreate(uint32_t(r.right),uint32_t(r.bottom))){Sleep(12);continue;}
            auto now=Clock::now();float elapsed=std::chrono::duration<float>(now-last).count();last=now;
            float w=float(vk.extent.width),h=float(vk.extent.height);auto& cam=app.scene.cam;cam.fit(w,h,app.game.board);
            app.game.hover=app.game.board.end==End::playing&&app.mouseY>=topHud&&app.mouseY<h-bottomHud?cam.pick(float(app.mouseX),float(app.mouseY),app.game.board):-1;
            app.game.update(std::clamp(elapsed,0.f,.05f),chunks);app.scene.render(w,h,app.game,mesh,chunks);
            app.ready=vk.draw(app.scene.v,app.scene.bg,app.scene.solid,app.scene.effectsEnd,app.scene.hud,topHud,bottomHud);
        }
        log<<"Closing native window"<<std::endl;return 0;
    }catch(const std::exception& e){return reportFailure(nullptr,e.what());}
    catch(...){return reportFailure(nullptr,"Unexpected native error");}
}