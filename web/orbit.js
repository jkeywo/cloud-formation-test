const initialYaw = -.62;
const initialPitch = .42;

export function orbitCamera(canvases, enabled, invalidate) {
  let yaw = initialYaw;
  let pitch = initialPitch;
  let zoom = 1;
  let drag;
  function rotate(dx, dy) {
    yaw = (yaw - dx * .008) % (2 * Math.PI);
    pitch = Math.max(-1.45, Math.min(1.45, pitch + dy * .008));
    invalidate();
  }
  for (const canvas of Object.values(canvases)) {
    canvas.addEventListener('pointerdown', event => {
      if (!enabled() || event.button !== 0 || drag) return;
      drag = { id: event.pointerId, x: event.clientX, y: event.clientY };
      canvas.setPointerCapture(event.pointerId);
      canvas.classList.add('orbit-dragging');
    });
    canvas.addEventListener('pointermove', event => {
      if (!enabled() || drag?.id !== event.pointerId) return;
      rotate(event.clientX - drag.x, event.clientY - drag.y);
      drag.x = event.clientX;
      drag.y = event.clientY;
    });
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
      canvas.addEventListener(type, event => {
        if (drag?.id !== event.pointerId) return;
        drag = undefined;
        canvas.classList.remove('orbit-dragging');
      });
    }
    canvas.addEventListener('wheel', event => {
      if (!enabled()) return;
      event.preventDefault();
      zoom = Math.max(.65, Math.min(1.8, zoom * Math.exp(-event.deltaY * .001)));
      invalidate();
    }, { passive: false });
    canvas.addEventListener('keydown', event => {
      if (!enabled()) return;
      const move = { ArrowLeft: [-18, 0], ArrowRight: [18, 0], ArrowUp: [0, -18], ArrowDown: [0, 18] }[event.key];
      if (!move) return;
      event.preventDefault();
      rotate(...move);
    });
  }
  return {
    reset() {
      yaw = initialYaw;
      pitch = initialPitch;
      zoom = 1;
      invalidate();
    },
    parameters(width, height, opacity, vapour, columns, time) {
      const s = Math.sin(yaw), c = Math.cos(yaw);
      const y = Math.sin(pitch), r = Math.cos(pitch);
      const scale = 1.52 / zoom;
      const aspect = width / height;
      return Float32Array.of(
        r * s, y, r * c, opacity,
        c, 0, -s, scale * Math.max(1, aspect),
        -s * y, r, -c * y, scale * Math.max(1, 1 / aspect),
        Number(vapour), 16 + columns * .3125, time, 0,
      );
    },
  };
}

export const orbitFragment = `#version 300 es
precision highp float;
precision highp sampler3D;
in vec2 uv;
out vec4 pixel;
uniform sampler3D volume;
uniform vec4 pose[4];

float cloudGrain(vec3 cell) {
  vec3 p = fract(cell * vec3(.1031,.11369,.13787));
  p += dot(p,p.yzx + 19.19);
  return fract((p.x + p.y) * p.z);
}
float cloudDetail(vec3 position) {
  vec3 cell = floor(position);
  vec3 f = smoothstep(vec3(0.),vec3(1.),fract(position));
  float near = mix(mix(cloudGrain(cell),cloudGrain(cell + vec3(1,0,0)),f.x),
    mix(cloudGrain(cell + vec3(0,1,0)),cloudGrain(cell + vec3(1,1,0)),f.x),f.y);
  cell.z += 1.;
  float far = mix(mix(cloudGrain(cell),cloudGrain(cell + vec3(1,0,0)),f.x),
    mix(cloudGrain(cell + vec3(0,1,0)),cloudGrain(cell + vec3(1,1,0)),f.x),f.y);
  return mix(near,far,f.z);
}

void main() {
  vec2 screen = vec2(uv.x * 2. - 1., 1. - uv.y * 2.);
  vec3 direction = -pose[0].xyz;
  vec3 origin = -direction * 4. + pose[1].xyz * (screen.x * pose[1].w)
                              + pose[2].xyz * (screen.y * pose[2].w);
  vec3 extent = vec3(1.,.58,1.);
  vec3 inverse = sign(direction + .000001) / max(abs(direction),vec3(.00001));
  vec3 a = (-extent - origin) * inverse, b = (extent - origin) * inverse;
  vec3 entry = min(a,b), exit = max(a,b);
  float start = max(max(entry.x,entry.y),entry.z);
  float end = min(min(exit.x,exit.y),exit.z);
  bool vapour = pose[3].x > .5;
  float skyHeight = clamp(uv.y,0.,1.);
  vec3 sky = vapour ? mix(vec3(.040,.087,.15),vec3(.16,.26,.37),skyHeight)
                    : mix(vec3(.13,.31,.52),vec3(.44,.61,.75),skyHeight);
  vec3 ground = origin + direction * ((-.58 - origin.y) * inverse.y);
  if (direction.y < -.00001 && ground.y < origin.y && max(abs(ground.x),abs(ground.z)) < 1.) {
    vec2 grid = abs(fract(ground.xz * 8. + .5) - .5);
    float line = 1. - smoothstep(.015,.045,min(grid.x,grid.y));
    sky = mix(vec3(.095,.17,.21),vec3(.19,.32,.35),line * .55);
  }
  vec4 cloud = vec4(0);
  if (end > start) {
    float stepSize = (end - start) / pose[3].y;
    for (int i = 0; i < int(pose[3].y); i++) {
      vec3 point = origin + direction * (start + (float(i) + .5) * stepSize);
      vec3 tex = point / (extent * 2.) + .5;
      tex.y = 1. - tex.y;
      vec4 water = textureLod(volume,tex,0.);
      vec2 cloudWater = water.yz;
      if (!vapour) cloudWater = mix(cloudWater,textureLod(volume,tex,2.).yz,.45);
      float condensate = cloudWater.x + cloudWater.y;
      float rainDensity = water.w * .20;
      float cloudDensity = 0.;
      if (!vapour && condensate > 0.) {
        // Give thin condensate a soft opacity, with texture proportional to its density.
        cloudDensity = 1.25 * pow(condensate,.76);
        if (condensate > .006) {
          float grain = cloudDetail(tex * vec3(36.,22.,36.) + pose[3].z * vec3(.16,.08,.11));
          cloudDensity *= mix(1.,mix(.90,1.10,grain),smoothstep(.006,.020,condensate));
        }
      }
      float density = vapour ? max(0.,water.x - .24) * .45 : cloudDensity + rainDensity;
      float sideDistance = min(min(tex.x,1. - tex.x),min(tex.z,1. - tex.z));
      density *= smoothstep(0.,.075,sideDistance);
      if (density < (vapour ? .006 : .001)) continue;
      vec3 colour = vec3(.30,.87,.72);
      if (!vapour) {
        vec3 rainColour = vec3(.36,.43,.51);
        colour = rainColour;
        if (cloudDensity > 0.) {
          // Sample sunward condensate for direct light and keep diffuse skylight in shadow.
          vec3 sunStep = vec3(-.045,-.078,-.033);
          vec4 nearSun = textureLod(volume,tex + sunStep,0.);
          vec4 farSun = textureLod(volume,tex + sunStep * 3.,0.);
          float opticalDepth = .21 * condensate + .50 * (nearSun.y + nearSun.z) + .90 * (farSun.y + farSun.z);
          float sunlight = exp(-5.4 * opticalDepth);
          vec3 ambient = mix(vec3(.43,.50,.60),vec3(.62,.69,.78),1. - tex.y);
          vec3 sunColour = mix(vec3(1.,.985,.96),vec3(.88,.94,1.),cloudWater.y / condensate);
          colour = mix(ambient,sunColour,sunlight);
          colour = mix(colour,rainColour,rainDensity / (cloudDensity + rainDensity));
        }
        // Blend cloud and daylight in approximate linear light.
        colour *= colour;
      }
      float alpha = 1. - exp(-density * pose[0].w * stepSize * (vapour ? 5. : 10.));
      cloud += (1. - cloud.a) * vec4(colour * alpha, alpha);
      if (cloud.a > .985) break;
    }
  }
  vec3 background = vapour ? sky : sky * sky;
  vec3 result = cloud.rgb + (1. - cloud.a) * background;
  pixel = vec4(vapour ? result : sqrt(result),1.);
}`;
