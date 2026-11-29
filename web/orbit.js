const initialYaw = -.62;
const initialPitch = .42;

export function orbitCamera(canvases, enabled, invalidate) {
  let yaw = initialYaw;
  let pitch = initialPitch;
  let zoom = 1;
  let targetHeight = 0;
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
      targetHeight = 0;
      invalidate();
    },
    faceRainbow(sunAngle) {
      const arc = sunAngle * Math.PI / 180;
      const elevation = Math.asin(Math.sin(arc));
      const sunYaw = Math.atan2(.81 * Math.cos(arc), -.58643 * Math.cos(arc));
      pitch = Math.min(1.45, elevation + .05);
      const angle = 41.4 * Math.PI / 180;
      targetHeight = -.30;
      const offset = (Math.cos(angle) - Math.sin(pitch) * Math.sin(elevation)) / (Math.cos(pitch) * Math.cos(elevation));
      if (Math.abs(offset) <= 1) yaw = sunYaw - Math.acos(offset);
      else {
        yaw = sunYaw;
        pitch = elevation - angle;
      }
      invalidate();
    },
    parameters(width, height, opacity, vapour, columns, time, sunAngle, precipitationOnly = false) {
      const s = Math.sin(yaw), c = Math.cos(yaw);
      const y = Math.sin(pitch), r = Math.cos(pitch);
      const scale = 1.52 / zoom;
      const aspect = width / height;
      const arc = (sunAngle ?? 0) * Math.PI / 180;
      const horizon = Math.cos(arc);
      return Float32Array.of(
        r * s, y, r * c, opacity,
        c, 0, -s, scale * Math.max(1, aspect),
        -s * y, r, -c * y, scale * Math.max(1, 1 / aspect),
        vapour ? 1 : precipitationOnly ? 2 : 0, 16 + columns * .3125, time, targetHeight,
        .81 * horizon, Math.sin(arc), -.58643 * horizon, Number(sunAngle !== undefined),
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
uniform sampler3D frozenVolume;
uniform vec4 pose[5];

const vec3 extent = vec3(1.,.58,1.);

vec3 volumeUV(vec3 point) {
  vec3 tex = point / (extent * 2.) + .5;
  tex.y = 1. - tex.y;
  return tex;
}

vec2 rayInterval(vec3 origin, vec3 inverse, vec3 bounds) {
  vec3 a = (-bounds - origin) * inverse, b = (bounds - origin) * inverse;
  vec3 near = min(a,b), far = max(a,b);
  return vec2(max(max(near.x,near.y),near.z), min(min(far.x,far.y),far.z));
}

vec3 reciprocal(vec3 direction) {
  return mix(vec3(-1),vec3(1),greaterThanEqual(direction,vec3(0))) / max(abs(direction),vec3(.00001));
}

float sunlightAt(vec3 point, vec3 sun, vec3 inverseSun, float opacity) {
  vec2 span = rayInterval(point,inverseSun,extent);
  float start = max(.024,span.x);
  if (span.y <= start) return 1.;
  float stepSize = (span.y - start) / 6.;
  float depth = 0.;
  for (int i = 0; i < 6; i++) {
    vec3 tex = volumeUV(point + sun * (start + (float(i) + .5) * stepSize));
    vec4 water = textureLod(volume,tex,2.);
    float edge = min(min(tex.x,1. - tex.x),min(tex.z,1. - tex.z));
    vec2 solids = textureLod(frozenVolume,tex,0.).rg;
    depth += (water.y + water.z + water.w * .12 + .16 * solids.x + .09 * solids.y) * smoothstep(0.,.075,edge);
  }
  return exp(-depth * stepSize * 15. * opacity);
}

// Integrate sunlit air and its cloud shadows along a coarse viewing ray.
float airScattering(vec3 origin, vec3 direction, vec3 inverse, vec3 sun, vec3 inverseSun, float opacity) {
  vec2 span = rayInterval(origin,inverse,vec3(1.43,.59,1.43));
  float stepSize = (span.y - span.x) / 7.;
  if (stepSize <= 0.) return 0.;
  float scattered = 0.;
  for (int i = 0; i < 7; i++) {
    vec3 point = origin + direction * (span.x + (float(i) + .5) * stepSize);
    float edge = 1. - smoothstep(.92,1.41,max(abs(point.x),abs(point.z)));
    float fade = edge * (1. - smoothstep(.36,.59,abs(point.y)));
    if (fade > 0.) scattered += fade * (sunlightAt(point,sun,inverseSun,opacity) - .82);
  }
  return scattered * stepSize;
}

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
  bool vapour = pose[3].x == 1.;
  bool precipitationOnly = pose[3].x == 2.;
  bool dynamicLighting = pose[4].w > .5 && !vapour;
  vec3 direction = -pose[0].xyz;
  vec3 offset = pose[1].xyz * (screen.x * pose[1].w) + pose[2].xyz * (screen.y * pose[2].w);
  vec3 origin = -direction * 4. + vec3(0,pose[3].w,0);
  if (dynamicLighting) direction = normalize(direction + offset / 4.);
  else origin += offset;
  vec3 inverse = reciprocal(direction);
  vec2 span = rayInterval(origin,inverse,extent);
  float start = span.x, end = span.y;
  float skyHeight = clamp(uv.y,0.,1.);
  vec3 sky = vapour ? mix(vec3(.040,.087,.15),vec3(.16,.26,.37),skyHeight)
                    : mix(vec3(.13,.31,.52),vec3(.44,.61,.75),skyHeight);
  vec3 ground = origin + direction * ((-.58 - origin.y) * inverse.y);
  bool onGround = direction.y < -.00001 && ground.y < origin.y && max(abs(ground.x),abs(ground.z)) < 1.;
  if (onGround) {
    vec2 grid = abs(fract(ground.xz * 8. + .5) - .5);
    float line = 1. - smoothstep(.015,.045,min(grid.x,grid.y));
    sky = mix(vec3(.095,.17,.21),vec3(.19,.32,.35),line * .55);
  }
  vec3 sun = pose[4].xyz, inverseSun = vec3(0), sunColour = vec3(1), bowSpectrum = vec3(0);
  float daylight = 1., sunward = 0.;
  vec3 background = vapour ? sky : sky * sky;
  if (dynamicLighting) {
    inverseSun = reciprocal(sun);
    daylight = smoothstep(.01,.78,sun.y);
    float airMass = 1. / (.13 + .87 * sun.y);
    sunColour = exp(-vec3(.085,.19,.43) * airMass);
    float cosine = dot(direction,sun);
    // A primary bow is centred on the antisolar direction. Red is on the outside.
    if (!precipitationOnly && cosine < -.71 && cosine > -.80) {
      float angle = degrees(acos(-cosine));
      vec3 spectral = (vec3(42.2,41.35,40.45) - angle) * vec3(2.5,2.5,2.2);
      bowSpectrum = exp(-spectral * spectral);
    }
    sunward = pow(max(0.,cosine),4.);
    float rayleigh = .75 * (1. + cosine * cosine);
    float aerosol = pow(max(0.,cosine),14.);
    vec3 daySky = mix(vec3(.035,.13,.32),vec3(.30,.52,.70),skyHeight);
    vec3 twilight = mix(vec3(.019,.031,.090),vec3(.102,.095,.158),skyHeight);
    vec3 glow = vec3(1.,.31,.08) * (.06 + .32 * sunward) * (1. - daylight) * skyHeight;
    float disc = smoothstep(.9994,.9997,cosine);
    background = mix(twilight,daySky,daylight) * (.75 + .25 * rayleigh) + glow
      + sunColour * (.24 * aerosol + 2. * disc);
    if (onGround) {
      float transmission = sunlightAt(ground,sun,inverseSun,pose[0].w);
      float incidence = .16 + 1.44 * sqrt(sun.y);
      background = sky * sky * (vec3(.55,.61,.71) + incidence * sunColour * transmission);
    }
    float shafts = airScattering(origin,direction,inverse,sun,inverseSun,pose[0].w);
    float scatterStrength = (.40 + .32 * sunward) * (1. - .63 * daylight);
    background = max(vec3(0),background + sunColour * shafts * scatterStrength * (onGround ? .55 : 1.));
  }
  vec4 cloud = vec4(0);
  vec3 rainbow = vec3(0);
  if (end > start) {
    float stepSize = (end - start) / pose[3].y;
    for (int i = 0; i < int(pose[3].y); i++) {
      vec3 point = origin + direction * (start + (float(i) + .5) * stepSize);
      vec3 tex = volumeUV(point);
      vec4 water = textureLod(volume,tex,0.);
      vec2 cloudWater = water.yz;
      if (!vapour) cloudWater = mix(cloudWater,textureLod(volume,tex,2.).yz,.45);
      float condensate = cloudWater.x + cloudWater.y;
      vec2 solids = vapour ? vec2(0) : textureLod(frozenVolume,tex,0.).rg;
      vec3 falling = vec3(water.w,solids);
      vec3 precip = vec3(0);
      float time = pose[3].z;
      if (falling.x > .003 && !vapour) precip.x = falling.x * (.29 + 1.1 *
          smoothstep(.37,.78,cloudDetail(tex * vec3(110,14,110) - vec3(0,time*8.,0))));
      if (falling.y > .003) precip.y = falling.y * (.28 + 1.45 *
          smoothstep(.43,.83,cloudDetail(tex * vec3(64,55,64) - vec3(time*.7,time*4.,0))));
      if (falling.z > .003) precip.z = falling.z * (.28 + 2.3 *
          smoothstep(.54,.88,cloudDetail(tex * vec3(69,63,69) - vec3(0,time*13.,0))));
      float precipitationDensity = precip.x + precip.y + precip.z;
      float cloudDensity = 0.;
      if (!vapour && !precipitationOnly && condensate > 0.) {
        // Give thin condensate a soft opacity, with texture proportional to its density.
        cloudDensity = 1.25 * pow(condensate,.76);
        if (condensate > .006) {
          float grain = cloudDetail(tex * vec3(36.,22.,36.) + pose[3].z * vec3(.16,.08,.11));
          cloudDensity *= mix(1.,mix(.90,1.10,grain),smoothstep(.006,.020,condensate));
        }
      }
      float density = vapour ? max(0.,water.x - .24) * .45 : cloudDensity + precipitationDensity;
      float sideDistance = min(min(tex.x,1. - tex.x),min(tex.z,1. - tex.z));
      float boundary = smoothstep(0.,.075,sideDistance);
      density *= boundary;
      if (water.w > .003 && max(max(bowSpectrum.x,bowSpectrum.y),bowSpectrum.z) > .018) {
        float transmission = sunlightAt(point,sun,inverseSun,pose[0].w);
        rainbow += (1. - cloud.a) * bowSpectrum * sunColour * (water.w * boundary * transmission * stepSize * 14.);
      }
      if (density < (vapour ? .006 : .001)) continue;
      vec3 colour = vec3(.30,.87,.72);
      if (!vapour) {
        vec3 rainColour = vec3(.41,.72,.92), snowColour = vec3(.90,.95,1.), hailColour = vec3(.78,.59,.96);
        if (dynamicLighting) {
          rainColour *= rainColour; snowColour *= snowColour; hailColour *= hailColour;
        }
        vec3 precipColour = (rainColour * precip.x + snowColour * precip.y + hailColour * precip.z)
          / max(.00001,precipitationDensity);
        colour = precipColour;
        if (cloudDensity > 0.) {
          if (dynamicLighting) {
            float transmission = sunlightAt(point,sun,inverseSun,pose[0].w);
            vec3 ambient = mix(vec3(.085,.090,.145),vec3(.24,.30,.39),daylight) * (1.05 - .38 * tex.y);
            colour = ambient + sunColour * transmission * (.68 + .26 * sunward);
          } else {
            vec3 sunStep = vec3(-.045,-.078,-.033);
            vec4 nearSun = textureLod(volume,tex + sunStep,0.);
            vec4 farSun = textureLod(volume,tex + sunStep * 3.,0.);
            float opticalDepth = .21 * condensate + .50 * (nearSun.y + nearSun.z) + .90 * (farSun.y + farSun.z);
            float sunlight = exp(-5.4 * opticalDepth);
            vec3 ambient = mix(vec3(.43,.50,.60),vec3(.62,.69,.78),1. - tex.y);
            vec3 daylightTint = mix(vec3(1.,.985,.96),vec3(.88,.94,1.),cloudWater.y / condensate);
            colour = mix(ambient,daylightTint,sunlight);
          }
          colour = mix(colour,precipColour,precipitationDensity / (cloudDensity + precipitationDensity));
        }
        if (!dynamicLighting) colour *= colour;
      }
      float alpha = 1. - exp(-density * pose[0].w * stepSize * (vapour ? 5. : 10.));
      cloud += (1. - cloud.a) * vec4(colour * alpha, alpha);
      if (cloud.a > .985) break;
    }
  }
  vec3 result = cloud.rgb + (1. - cloud.a) * background + rainbow;
  pixel = vec4(vapour ? result : sqrt(result),1.);
}`;
