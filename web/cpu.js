import { orbitFragment } from './orbit.js';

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
uniform sampler2D frozenField;
uniform ivec2 grid;
uniform float opacity;
uniform bool vapour;
uniform bool precipitationOnly;
uniform bool section;
uniform float time;
vec4 cell(sampler2D field, ivec2 p) {
  ivec2 mask = grid - 1;
  return texelFetch(field, ivec2(p.x & mask.x, section ? clamp(p.y, 0, mask.y) : p.y & mask.y), 0);
}
vec4 sampleField(sampler2D field, vec2 pos) {
  ivec2 p = ivec2(floor(pos));
  vec2 f = fract(pos);
  return mix(mix(cell(field,p), cell(field,p + ivec2(1,0)), f.x),
             mix(cell(field,p + ivec2(0,1)), cell(field,p + ivec2(1,1)), f.x), f.y);
}
float grain(vec2 point) {
  vec2 p = fract(point * vec2(.1031,.11369));
  p += dot(p, p.yx + 19.19);
  return fract(p.x * p.y);
}
float cloudTexture(vec2 pos) {
  vec2 p = floor(pos);
  vec2 f = smoothstep(vec2(0.),vec2(1.),fract(pos));
  return mix(mix(grain(p),grain(p + vec2(1,0)),f.x),
             mix(grain(p + vec2(0,1)),grain(p + vec2(1,1)),f.x),f.y);
}
void main() {
  vec2 pos = uv * vec2(grid) - 0.5;
  vec4 state = sampleField(water,pos);
  vec3 sky = section ? mix(vec3(.10,.29,.53),vec3(.49,.70,.81),uv.y * uv.y)
                     : vec3(.038,.107,.17);
  if (vapour) sky = vec3(.027,.05,.10);
  if (!vapour) {
    vec3 rates = vec3(state.w,sampleField(frozenField,pos).rg);
    vec3 pattern = vec3(.45 + cloudTexture(pos * vec2(2.6,.40) - vec2(0,time * 6.)),
      .50 + cloudTexture(pos * 1.65 - vec2(time*.4,time * 2.)),
      .30 + cloudTexture(pos * 3.1 - vec2(0,time * 7.)));
    vec3 strength = rates * pattern * vec3(3.5,5.,6.);
    float total = strength.x + strength.y + strength.z;
    vec3 tint = (vec3(.41,.72,.92) * strength.x + vec3(.90,.95,1.) * strength.y + vec3(.78,.59,.96) * strength.z)
      / max(.0001,total);
    sky = mix(sky,tint,1. - exp(-total));
  }
  float density = precipitationOnly ? 0. : (state.y + state.z) * opacity;
  vec4 sunward = sampleField(water,pos - vec2(.8,1.25));
  float textureDetail = cloudTexture(pos * 1.4 + time * vec2(.29,.11))
      + cloudTexture(pos * .6 + 31.7 + time * vec2(.12,.07)) - 1.;
  float lighting = clamp(.70 + 1.8 * (state.y + state.z - sunward.y - sunward.z) + .035 * textureDetail, .25, 1.);
  float alpha = vapour ? smoothstep(.02,.85,state.x) : 1. - exp(-2.1 * density * (1. + .12 * textureDetail));
  vec3 iceTint = mix(vec3(1.,.98,.95),vec3(.86,.92,1.),clamp(state.z * 5.,0.,1.));
  vec3 colour = vapour ? mix(vec3(.08,.25,.35),vec3(.41,.97,.80),alpha)
                       : mix(vec3(.45,.54,.67),iceTint,lighting);
  pixel = vec4(mix(sky,colour,vapour ? sqrt(alpha) : alpha),1.);
}`;

export async function loadCpu() {
  // A minimal module with one SIMD local detects support without downloading both builds.
  const simd = WebAssembly.validate(Uint8Array.of(
    0, 97, 115, 109, 1, 0, 0, 0, 1, 4, 1, 96, 0, 0, 3, 2, 1, 0, 10, 6, 1, 4, 1, 1, 123, 11,
  ));
  const response = await fetch(new URL(simd ? './cloud.wasm' : './cloud-scalar.wasm', import.meta.url));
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
  const vs = shader(gl.VERTEX_SHADER, vertex);
  function link(source) {
    const program = gl.createProgram();
    const fs = shader(gl.FRAGMENT_SHADER, source);
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
    gl.deleteShader(fs);
    return program;
  }
  const program = link(fragment);
  const orbitProgram = link(orbitFragment);
  gl.deleteShader(vs);
  const pose = gl.getUniformLocation(orbitProgram, 'pose[0]');
  gl.useProgram(orbitProgram);
  gl.uniform1i(gl.getUniformLocation(orbitProgram, 'frozenVolume'), 1);
  gl.useProgram(program);
  gl.uniform1i(gl.getUniformLocation(program, 'frozenField'), 1);
  const uniforms = Object.fromEntries(['grid', 'opacity', 'vapour', 'precipitationOnly', 'section', 'time'].map(key =>
    [key, gl.getUniformLocation(program, key)]));
  const texture = gl.createTexture();
  const volume = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_3D, volume);
  gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_NEAREST);
  gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAX_LEVEL, 2);
  for (const axis of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T, gl.TEXTURE_WRAP_R]) {
    gl.texParameteri(gl.TEXTURE_3D, axis, gl.CLAMP_TO_EDGE);
  }
  gl.activeTexture(gl.TEXTURE1);
  const frozenVolume = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_3D, frozenVolume);
  gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  for (const axis of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T, gl.TEXTURE_WRAP_R]) {
    gl.texParameteri(gl.TEXTURE_3D, axis, gl.CLAMP_TO_EDGE);
  }
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  let width = 0;
  let height = 0;
  let volumeSize = 0;
  let previousWorld;
  let previousTick;
  return {
    orbit(pack, world, tick, camera, packFrozen) {
      const [w, h, d] = world.dimensions;
      gl.activeTexture(gl.TEXTURE0);
      if (volumeSize !== w * h * d) {
        volumeSize = w * h * d;
        gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA8, w, h, d, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
        gl.activeTexture(gl.TEXTURE1);
        gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA8, w, h, d, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
        gl.activeTexture(gl.TEXTURE0);
      }
      if (world !== previousWorld || tick !== previousTick) {
        gl.texSubImage3D(gl.TEXTURE_3D, 0, 0, 0, 0, w, h, d, gl.RGBA, gl.UNSIGNED_BYTE, pack());
        gl.generateMipmap(gl.TEXTURE_3D);
        if (packFrozen) {
          gl.activeTexture(gl.TEXTURE1);
          gl.texSubImage3D(gl.TEXTURE_3D, 0, 0, 0, 0, w, h, d, gl.RGBA, gl.UNSIGNED_BYTE, packFrozen());
        }
        previousWorld = world;
        previousTick = tick;
      }
      gl.useProgram(orbitProgram);
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.uniform4fv(pose, camera);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    },
    plane(state, columns, rows, opacity, vapour, section, time, packFrozen, precipitationOnly = false) {
    gl.useProgram(program);
    gl.activeTexture(gl.TEXTURE0);
    if (width !== columns || height !== rows) {
      width = columns;
      height = rows;
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, width, height, 0, gl.RGBA, gl.FLOAT, null);
      gl.activeTexture(gl.TEXTURE1);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RG32F, width, height, 0, gl.RG, gl.FLOAT, null);
      gl.activeTexture(gl.TEXTURE0);
    }
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, width, height, gl.RGBA, gl.FLOAT, state);
    if (packFrozen) {
      gl.activeTexture(gl.TEXTURE1);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, width, height, gl.RG, gl.FLOAT, packFrozen());
    }
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.uniform2i(uniforms.grid, width, height);
    gl.uniform1f(uniforms.opacity, opacity);
    gl.uniform1i(uniforms.vapour, vapour);
    gl.uniform1i(uniforms.precipitationOnly, precipitationOnly);
    gl.uniform1i(uniforms.section, section);
    gl.uniform1f(uniforms.time, time);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    },
  };
}
