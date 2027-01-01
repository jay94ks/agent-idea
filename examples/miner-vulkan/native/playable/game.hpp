#pragma once
#include "assets.hpp"
#include <random>

namespace miner {
constexpr float pi=3.14159265359f;
constexpr float hitStopSeconds=.10f, breakupSeconds=.22f;
inline float eased(float t){t=std::clamp(t,0.f,1.f);return t*t*(3.f-2.f*t);}
struct Level{int w,h,mines;};
constexpr Level levels[]={{9,9,10},{16,16,40},{30,16,99}};
struct Cell{bool mine{},open{},flag{};int adjacentMines{};};
enum class End{playing,lost,won};
struct Board{
    Level l=levels[0];std::vector<Cell> cells;uint32_t seed{};int flags{},opened{},hit=-1;bool armed{},smoke{};End end=End::playing;
    void reset(int level,uint32_t s,bool demo){l=levels[level];cells.assign(size_t(l.w)*l.h,{});seed=s;smoke=demo;flags=opened=0;hit=-1;armed=false;end=End::playing;}
    template<class F>void neighbors(int n,F f)const{int x=n%l.w,y=n/l.w;for(int dy=-1;dy<=1;++dy)for(int dx=-1;dx<=1;++dx)if((dx||dy)&&x+dx>=0&&x+dx<l.w&&y+dy>=0&&y+dy<l.h)f(n+dy*l.w+dx);}
    void arm(int n){std::vector<int> pool;for(int i=0;i<int(cells.size());++i)if(std::abs(i%l.w-n%l.w)>1||std::abs(i/l.w-n/l.w)>1)pool.push_back(i);
        if(!smoke){std::mt19937 rng(seed);for(size_t i=pool.size();i>1;--i)std::swap(pool[i-1],pool[rng()%i]);}
        else {auto next=pool.begin();auto prefer=[&](int id){auto at=std::find(next,pool.end(),id);if(at!=pool.end()){std::iter_swap(next,at);++next;}};for(int y=0;y<3;++y)for(int x=0;x<3;++x)if(x!=1||y!=1)prefer(y*l.w+x);prefer(3);prefer(4);auto pocket=std::find(next,pool.end(),l.w+1);if(pocket!=pool.end())std::iter_swap(pocket,pool.end()-1);}
        for(int i=0;i<l.mines;++i)cells[pool[i]].mine=true;for(int i=0;i<int(cells.size());++i)neighbors(i,[&](int j){cells[i].adjacentMines+=cells[j].mine;});armed=true;}
    void flag(int i){if(i<0||i>=int(cells.size())||end!=End::playing||cells[i].open)return;auto& c=cells[i];c.flag=!c.flag;flags+=c.flag?1:-1;}
    void reveal(int i){if(i<0||i>=int(cells.size())||end!=End::playing||cells[i].flag||cells[i].open)return;if(!armed)arm(i);
        if(cells[i].mine){hit=i;end=End::lost;return;}std::vector<int> queue;
        auto open=[&](int j){auto& c=cells[j];if(c.open||c.flag||c.mine)return;c.open=true;++opened;if(c.adjacentMines==0)queue.push_back(j);};open(i);
        for(size_t k=0;k<queue.size();++k)neighbors(queue[k],open);if(opened==int(cells.size())-l.mines)end=End::won;
    }
    V point(int i)const{return{float(i%l.w)-(l.w-1)*.5f,0,float(i/l.w)-(l.h-1)*.5f};}
};
inline void selfTest(){
    auto check=[](bool ok,const char* e){if(!ok)throw std::runtime_error(e);};Board b;
    for(int difficulty=0;difficulty<3;++difficulty){b.reset(difficulty,42,false);int first=b.l.w+1;b.flag(first);b.reveal(first);check(!b.armed&&b.flags==1,"flag guard");b.flag(first);b.flag(0);b.reveal(first);
        check(b.armed&&b.cells[first].open&&b.cells[first].adjacentMines==0&&!b.cells[0].open&&b.opened>1,"first reveal or flood");int mines=0,hit=-1;
        for(int i=0;i<int(b.cells.size());++i){int expectedAdjacentMines=0;b.neighbors(i,[&](int j){expectedAdjacentMines+=b.cells[j].mine;});check(expectedAdjacentMines==b.cells[i].adjacentMines,"adjacency");if(b.cells[i].mine){++mines;hit=i;}}
        check(mines==b.l.mines,"mine total");b.reveal(hit);check(b.end==End::lost&&b.hit==hit,"loss");int opened=b.opened;b.reveal(0);check(b.opened==opened,"terminal input");auto previous=b.cells;
        b.reset(difficulty,42,false);b.reveal(first);check(b.flags==0&&b.hit==-1,"retry");for(int i=0;i<int(b.cells.size());++i){check(previous[i].mine==b.cells[i].mine,"determinism");if(!b.cells[i].mine)b.reveal(i);}
        check(b.end==End::won,"victory");
    }
    b.reset(0,0,true);b.reveal(40);check(b.end==End::playing&&b.cells[0].mine&&b.cells[9].mine&&!b.cells[10].mine,"smoke layout");
}
inline V turn(V p,V a){float c=std::cos(a.x),s=std::sin(a.x);p={p.x,c*p.y-s*p.z,s*p.y+c*p.z};c=std::cos(a.z);s=std::sin(a.z);p={c*p.x-s*p.y,s*p.x+c*p.y,p.z};c=std::cos(a.y);s=std::sin(a.y);return{c*p.x+s*p.z,p.y,c*p.z-s*p.x};}
struct Piece{V p,v,angle,spin;bool grounded{};float floor{},roof{},radius{};};
struct Play{
    Board board;int level{},hover=-1,target=-1;uint32_t seed{};bool smoke{};V rover{};float yaw{},step{},clock{},lossAge{},carry{};std::vector<Piece> pieces;
    void reset(int l){level=l;board.reset(l,seed,smoke);rover=board.point((board.l.h/2)*board.l.w+board.l.w/2);hover=target=-1;yaw=-2.5f;step=clock=lossAge=carry=0;pieces.clear();}
    void choose(int i){if(board.end!=End::playing||i<0||board.cells[i].flag)return;target=i;}
    void start(const std::vector<Chunk>& parts){for(size_t i=0;i<parts.size();++i){float a=float(i)*2.399963f;V d{std::cos(a),0,std::sin(a)};float speed=1.05f+float(i%4)*.26f;pieces.push_back({rover+turn(parts[i].center,{0,yaw,0}),d*speed+V{0,2.4f+float(i%5)*.28f,0},{0,yaw,0},{2*d.z,1.8f+float(i%3),-2*d.x}});}}
    void physics(float dt,const std::vector<Chunk>& parts){
        for(size_t i=0;i<pieces.size();++i){auto& p=pieces[i];p.v.y-=9.8f*dt;p.p+=p.v*dt;p.angle+=p.spin*dt;float lo=1e6f,hi=-lo,r=0;
            for(auto& f:parts[i].faces)for(auto q:f.v){auto v=turn(q.p,p.angle);lo=std::min(lo,v.y);hi=std::max(hi,v.y);r=std::max(r,std::max(std::abs(v.x),std::abs(v.z)));}
            p.floor=p.p.y+lo;p.roof=p.p.y+hi;p.radius=r*.68f;float ex=board.l.w*.5f-.24f,ez=board.l.h*.5f-.24f;
            if(std::abs(p.p.x)>ex){p.p.x=std::clamp(p.p.x,-ex,ex);p.v.x*=-.32f;}if(std::abs(p.p.z)>ez){p.p.z=std::clamp(p.p.z,-ez,ez);p.v.z*=-.32f;}}
        std::vector<size_t> order(pieces.size());for(size_t i=0;i<order.size();++i)order[i]=i;
        std::stable_sort(order.begin(),order.end(),[&](auto a,auto b){return pieces[a].floor<pieces[b].floor;});
        for(auto i:order){auto& p=pieces[i];float support=.045f;for(auto j:order){if(i==j)break;auto& q=pieces[j];float dx=p.p.x-q.p.x,dz=p.p.z-q.p.z,r=p.radius+q.radius;
                if(q.grounded&&p.v.y<=0&&p.p.y>q.p.y&&p.floor>q.floor-.03f&&dx*dx+dz*dz<r*r)support=std::max(support,q.roof);}
            p.grounded=false;if(p.floor<=support){float shift=support-p.floor;p.p.y+=shift;p.floor+=shift;p.roof+=shift;if(p.v.y<0)p.v.y=p.v.y<-.68f?-p.v.y*.24f:0;p.v.x*=.78f;p.v.z*=.78f;p.spin=p.spin*.8f;if(dot(p.spin,p.spin)<.001f)p.spin={};p.grounded=p.v.y==0;}}
    }
    void update(float dt,const std::vector<Chunk>& parts){
        if(board.armed&&board.end==End::playing)clock+=dt;
        if(target>=0&&board.end==End::playing){V dest=board.point(target),d=dest-rover;float distance=std::sqrt(dot(d,d));if(distance>.001f)yaw=std::atan2(-d.z,d.x);float travel=9.f*dt;
            if(distance<=travel){rover=dest;int i=target;target=-1;board.reveal(i);if(board.end==End::lost)return;}else{rover+=d*(travel/distance);step+=travel*8;}}
        if(board.end==End::lost){
            // Presentation time continues while Luna holds the impact pose. Never
            // feed the held fraction of the frame to the fixed-step solver.
            float previous=lossAge;lossAge=std::min(lossAge+dt,breakupSeconds+5.f);
            if(lossAge>=breakupSeconds&&pieces.empty())start(parts);
            carry+=std::max(0.f,lossAge-std::max(previous,breakupSeconds));
            while(carry>=1.f/90){physics(1.f/90,parts);carry-=1.f/90;}
        }
    }
};
}