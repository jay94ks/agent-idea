#version 450
layout(push_constant) uniform Cell { int token; } cell;
layout(location=0) out vec4 color;

#ifdef M1
// M1 frame: +column, +row (toward front), up = WebGL +X,+Z,+Y.
// Positive Vulkan viewport height: framebuffer y increases with row.
// The orthographic board is viewed straight down, not from an orbit.
float sat(float v) { return clamp(v,0.,1.); }
vec3 lightM1(vec3 base, vec3 normal, vec2 material) {
    const float PI=3.14159265359;
    const vec3 cool=vec3(.56,.51,.92), warm=vec3(1.10,.96,.80);
    const vec3 V=vec3(0.,0.,1.);
    vec3 L=normalize(vec3(-.45,.35,.82));
    if (dot(normal,normal)<1e-8) return vec3(0.);
    vec3 N=normalize(normal);
    float x=sat(dot(N,L)), y=sat(dot(N,V));
    if (y<=0.) return vec3(0.);
    vec3 fill=M1==1 ? .06*base*cool : vec3(0.);
    vec3 halfSum=V+L;
    if (x<=0. || dot(halfSum,halfSum)<1e-8) return fill;
    vec3 H=normalize(halfSum);
    float m=sat(material.x), r=clamp(material.y,.04,1.);
    float a=r*r, a2=a*a, nh=sat(dot(N,H)), nh2=nh*nh;
    float q=(1.-nh2)+nh2*a2;
    float D=a2/(PI*q*q);
    float Vis=.5/max(x*sqrt(y*y*(1.-a2)+a2)+y*sqrt(x*x*(1.-a2)+a2),1e-5);
    vec3 F0=mix(vec3(.04),base,m);
    vec3 F=F0+(1.-F0)*pow(1.-sat(dot(H,V)),5.);
    vec3 d=(1.-F)*(1.-m)*base/PI, s=D*Vis*F;
    if (M1==0) return 3.2*x*(d+s);
    float b=smoothstep(.36,.56,x);
    float angular=mix(x,.18+.68*b,.72*smoothstep(0.,.12,x));
    vec3 rim=.08*x*pow(1.-y,4.)*vec3(.65,.72,1.);
    return fill+rim+3.2*(d*mix(cool,warm,b)*angular+.65*x*s/(1.+s));
}

vec3 stone(bool raised, vec2 slope) {
    vec3 rgb=(raised ? vec3(65,110,178) : vec3(26,43,71))/255.;
    vec3 base=mix(rgb/12.92,pow((rgb+.055)/1.055,vec3(2.4)),step(vec3(.04045),rgb));
    vec2 material=raised ? vec2(.05,.62) : vec2(.03,.78);
    vec3 c=lightM1(base,vec3(slope,1.),material);
    c=c/(1.+c); // exposure 1; UNORM attachment does not encode sRGB
    return 255.*mix(12.92*c,1.055*pow(c,vec3(1./2.4))-.055,step(vec3(.0031308),c));
}
#endif

// Three bits per row, most significant row first. Zero is an empty face.
const int glyph[9] = int[](0, 026227, 071747, 071717, 055711, 074717, 074757, 071111, 075757);
vec3 shade(ivec2 p, int t) {
    ivec2 d = min(p, 47-p);
    int edge = min(d.x,d.y);
    if (edge < 2 || d.x+d.y < 8) return vec3(8,13,32);
    bool raised = t == 35 || t == 70; // # or F
#ifdef M1
    if (edge < 6) {
        // Outward bevel on caps, inward on wells; keep the four-pixel ring.
        vec2 axis=d.x<d.y ? vec2(1,0) : vec2(0,1);
        return stone(raised,axis*sign(vec2(p)-23.5)*(raised ? .087/.072 : -.078/.075));
    }
#else
    bool key = min(p.x,p.y) == edge;
    if (edge < 6) {
        if (raised) return key ? vec3(156,225,255) : vec3(27,42,101);
        return key ? vec3(10,16,38) : vec3(68,98,134);
    }
#endif
    int x=p.x, y=p.y;
    if (t == 70) {
        if (x>=17 && x<=35 && abs(y-17)*2 <= 36-x) return vec3(255,181,45);
        if ((x>=14 && x<=16 && y>=9 && y<=36) ||
            (y>=35 && y<=37 && x>=10 && x<=26)) return vec3(255,251,222);
    } else if (t == 42) {
        vec2 q=vec2(p-24);
        if (length(q+vec2(4,5))<3.) return vec3(255,224,192);
        vec2 a=abs(q);
        if (length(q)<11. || (length(q)<16. && (min(a.x,a.y)<2. || abs(a.x-a.y)<2.)))
            return vec3(255,65,95);
    } else if (t>=49 && t<=56 && x>=15 && x<33 && y>=9 && y<39) {
        int bit=14-((y-9)/6*3+(x-15)/6);
        if (((glyph[t-48]>>bit)&1)!=0) return t==49 ? vec3(95,235,255) : vec3(255,233,145);
    }
#ifdef M1
    return stone(raised,vec2(0.));
#else
    return raised ? vec3(65,110,178)+vec3(0.5*(24-y)) : vec3(26,43,71);
#endif
}
void main() {
    color=vec4(shade(ivec2(gl_FragCoord.xy)%48,cell.token)/255.,1.);
}