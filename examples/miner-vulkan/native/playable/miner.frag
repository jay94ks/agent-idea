#version 450
layout(set=0,binding=0) uniform sampler2D atlas;
layout(location=0) in vec4 color;
layout(location=1) in vec2 uv;
layout(location=0) out vec4 pixel;
layout(constant_id=0) const bool encodeOutput=false;
void main(){
    pixel=color*texture(atlas,uv);
    if(encodeOutput) pixel.rgb=mix(12.92*pixel.rgb,1.055*pow(max(pixel.rgb,vec3(0)),vec3(1.0/2.4))-.055,greaterThan(pixel.rgb,vec3(.0031308)));
}