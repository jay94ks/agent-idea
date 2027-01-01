#version 450
// One oversized triangle clipped to the current cell's scissor.
void main() {
    vec2 p = vec2(gl_VertexIndex == 1 ? 3 : -1, gl_VertexIndex == 2 ? 3 : -1);
    gl_Position = vec4(p, 0, 1);
}