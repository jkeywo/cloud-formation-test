const vertex = `#version 300 es
out vec2 uv;
void main() {
  vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  uv = vec2(p.x, 1.0 - p.y);
  gl_Position = vec4(p * 2.0 - 1.0, 0, 1);
}`;

const fragment = `#version 300 es
precision highp float;
in vec2 uv;
out vec4 pixel;
uniform sampler2D water;
uniform ivec2 grid;
uniform float opacity;
uniform bool vapour;
uniform bool section;
vec4 cell(ivec2 p) {
  ivec2 mask = grid - 1;
  return texelFetch(water, ivec2(p.x & mask.x, section ? clamp(p.y, 0, mask.y) : p.y & mask.y), 0);
}
void main() {
  vec2 pos = uv * vec2(grid) - 0.5;
  ivec2 p = ivec2(floor(pos));
  vec2 f = fract(pos);
  vec4 state = mix(mix(cell(p), cell(p + ivec2(1,0)), f.x),
                   mix(cell(p + ivec2(0,1)), cell(p + ivec2(1,1)), f.x), f.y);
  vec3 sky = mix(vec3(.027,.05,.10), vec3(.09,.19,.28), section ? uv.y : .3);
  sky = mix(sky,vec3(.18,.40,.50),clamp(state.w * 3.,0.,.65));
  float alpha = vapour ? smoothstep(.02,.85,state.x) : smoothstep(0.,1.,(state.y + state.z) * opacity);
  vec3 iceTint = mix(vec3(.91,.97,1.),vec3(.74,.80,1.),clamp(state.z * 4.,0.,1.));
  vec3 colour = vapour ? mix(vec3(.08,.25,.35),vec3(.41,.97,.80),alpha)
                       : mix(vec3(.23,.43,.56),iceTint,sqrt(alpha));
  pixel = vec4(mix(sky,colour,clamp(sqrt(alpha),0.,1.)),1.);
}`;

export async function loadCpu() {
  const response = await fetch(new URL('./cloud.wasm', import.meta.url));
  if (!response.ok) throw new Error('WebAssembly asset could not be loaded.');
  const { instance } = await WebAssembly.instantiate(await response.arrayBuffer());
  return instance.exports;
}

export function cpuRenderer(canvas) {
  const gl = canvas.getContext('webgl2', { alpha: false, antialias: false });
  if (!gl) throw new Error('This browser needs WebGL 2 for CPU rendering.');
  function shader(type, source) {
    const handle = gl.createShader(type);
    gl.shaderSource(handle, source);
    gl.compileShader(handle);
    if (!gl.getShaderParameter(handle, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(handle));
    return handle;
  }
  const program = gl.createProgram();
  const vs = shader(gl.VERTEX_SHADER, vertex);
  const fs = shader(gl.FRAGMENT_SHADER, fragment);
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  gl.useProgram(program);
  const uniforms = Object.fromEntries(['grid', 'opacity', 'vapour', 'section'].map(key =>
    [key, gl.getUniformLocation(program, key)]));
  const texture = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  let width = 0;
  let height = 0;
  return (state, columns, rows, opacity, vapour, section) => {
    if (width !== columns || height !== rows) {
      width = columns;
      height = rows;
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, width, height, 0, gl.RGBA, gl.FLOAT, null);
    }
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, width, height, gl.RGBA, gl.FLOAT, state);
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.uniform2i(uniforms.grid, width, height);
    gl.uniform1f(uniforms.opacity, opacity);
    gl.uniform1i(uniforms.vapour, vapour);
    gl.uniform1i(uniforms.section, section);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };
}
