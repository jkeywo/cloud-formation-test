import { parameters } from './model.js';

const controls = {
  windDirection: ['Wind from', 'Compass bearing of the incoming wind. North is 360°, east 90°, south 180° and west 270°.'],
  windSpeed: ['Wind speed', 'Stronger wind carries air and moisture through the domain faster.'],
  shear: ['Vertical speed shear', 'Positive shear strengthens the incoming wind aloft. Negative shear weakens it aloft.'],
  moisture: ['Ground evaporation', 'Adds water vapour at the surface. Higher values increase the supply from the same ground conditions.'],
  mixing: ['Turbulent mixing', 'Higher values mix water across neighbouring cells more quickly, smoothing sharp gradients.'],
  condensation: ['Condensation rate', 'Higher values turn excess vapour into cloud water or ice faster once the air reaches saturation.'],
  evaporation: ['Cloud evaporation rate', 'Higher values return cloud water and ice to vapour faster in air below saturation.'],
  bandStrength: ['Convergence band strength', 'Strengthens the model’s moist bands and makes cloud formation within them easier.'],
  lift: ['Solar ground heating', 'Stronger heating supplies more warmth at the surface and can drive stronger thermals.'],
  gradient: ['Saturation decrease with height', 'Higher values reduce the amount of vapour needed to reach saturation aloft, as in a colder upper atmosphere.'],
  opacity: ['Cloud opacity', 'Changes the display opacity of existing clouds.'],
  stability: ['Atmospheric stability', 'Higher stability weakens vertical motion driven by buoyancy.'],
  cap: ['Inversion height', 'Raises or lowers the layer that limits rising thermals.'],
  temperature: ['Air temperature offset', 'Warmer air needs more vapour to reach saturation and raises the altitude where ice starts forming.'],
  freezing: ['Reference freezing level', 'Raises or lowers the onset of ice formation. The air temperature offset also shifts this level.'],
  rain: ['Precipitation efficiency', 'Higher values convert cloud water to rain more readily. In the wrapped world, they also increase precipitation from ice.'],
  upperMoisture: ['Moist-layer humidity', 'Adds vapour to air in the selected elevated layer.'],
  moistureHeight: ['Moist-layer altitude', 'Moves the centre of the moist layer up or down.'],
  moistureDepth: ['Moist-layer half-thickness', 'Sets the distance above and below the layer centre over which the added moisture tapers off.'],
  sourceCycle: ['Day–night cycle duration', 'Sets how many simulation seconds one heating cycle lasts.'],
  drying: ['Dry-air exchange', 'Removes moisture and condensate as the model exchanges air with drier surroundings.'],
  thermalVariation: ['Surface heating contrast', 'Concentrates surface heating into hot patches separated by cooler ground.'],
  moistureFalloff: ['Humidity decrease with height', 'Higher values dry out the upper part of the background inflow relative to the surface.'],
  convectionFeedback: ['Moist convection feedback', 'Strengthens expansion cooling in updrafts, heat exchange during phase changes, and the pressure response to rising air.'],
  inletVariation: ['Inflow humidity contrast', 'Creates larger differences between moist and dry patches across the incoming air.'],
  inletWidth: ['Moist inflow width', 'Sets how much of the inlet face receives the extra humidity.'],
  inletRipple: ['Moist-layer height variation', 'Sets the peak-to-peak range within which the height of the incoming moist layer can vary.'],
  thermalScale: ['Surface heating patch scale', 'More patches across the domain produce smaller thermals.'],
  inversionStrength: ['Inversion strength', 'Increases the warmth of the air above the inversion and makes saturation harder there.'],
  boundaryHumidity: ['Boundary-layer relative humidity', 'Sets the initial relative humidity below the inversion. Restart to apply.'],
  freeHumidity: ['Free-atmosphere relative humidity', 'Sets the initial relative humidity above the inversion. Restart to apply.'],
  layerHumidity: ['Initial moist-layer humidity', 'Sets the reference relative humidity at the moist-layer centre on restart. Zero uses the background profile.'],
  layerVariation: ['Initial moist-layer humidity contrast', 'Sets how much the initial moist layer varies between patches. Restart to apply.'],
  cloudBase: ['Minimum cloud altitude', 'Sets the model’s lower bound for visible cloud. Saturation determines where cloud forms above it.'],
};

const edgeControls = {
  windSpeed: ['Inflow speed', 'Stronger incoming flow increases transport through the side boundaries.'],
  moisture: ['Low-level inflow humidity', 'Increases vapour supplied by incoming air near the surface.'],
  sourceCycle: ['Heating and pressure cycle', 'Sets the period of the model’s surface heating and incoming pressure variations.'],
  moistureHeight: ['Moist-layer altitude', 'Sets the centre height of the initial and incoming moist layers. The initial layer updates on restart.'],
  moistureDepth: ['Moist-layer half-thickness', 'Sets how far moisture tapers from the centre of the initial and incoming layers.'],
};

const flatControls = {
  moisture: ['Moisture supply', 'Adds vapour to the seeded convergence bands.'],
  sourceCycle: ['Moisture supply cycle', 'Sets the interval between peaks in moisture input.'],
  shear: ['East–west wind shear', 'Positive shear adds an eastward component aloft. Negative shear adds a westward component aloft.'],
  lift: ['Background ascent', 'Increases upward transport in the model’s active columns.'],
};

const percentageControls = new Set(['cloudBase', 'cap', 'freezing', 'moistureHeight', 'moistureDepth', 'inletRipple',
  'boundaryHumidity', 'freeHumidity', 'layerHumidity', 'inletWidth']);
const relativeControls = new Set(['moisture', 'mixing', 'condensation', 'evaporation', 'bandStrength', 'lift', 'gradient',
  'stability', 'rain', 'upperMoisture', 'drying', 'thermalVariation', 'moistureFalloff', 'convectionFeedback',
  'inletVariation', 'inversionStrength', 'layerVariation']);
const compass = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
const bearing = angle => (angle + 270) % 360 || 360;
const internalWindAngle = degrees => (degrees + 90) % 360;
const percent = fraction => `${Number((100 * fraction).toFixed(1))}%`;

function display(name, value, min, max, unit) {
  if (name === 'windDirection') return `${value}° ${compass[Math.round(value / 45) % 8]}`;
  if (percentageControls.has(name)) return percent(value);
  if (relativeControls.has(name)) return percent((value - min) / (max - min));
  if (name === 'thermalScale') return `${value} patches across`;
  if (name === 'windSpeed') return `${value}×`;
  if (name === 'temperature' || name === 'shear') return value > 0 ? `+${value}` : String(value);
  return value + unit;
}

export function buildWeatherControls(panel, { volume, wrapped, sky, preset, update }) {
  const boundary = volume && !wrapped;
  const forcing = volume
    ? [...(boundary ? [
      ['Boundary wind', ['windDirection', 'windSpeed', 'shear']],
      ['Incoming moisture', ['moisture', 'moistureFalloff', 'upperMoisture', 'moistureHeight', 'moistureDepth',
        'inletWidth', 'inletVariation', 'inletRipple', 'drying']],
    ] : []), ['Surface forcing', ['lift', ...(wrapped ? ['moisture'] : []), 'sourceCycle', 'thermalVariation', 'thermalScale']]]
    : [['Wind', ['windDirection', 'windSpeed', ...(sky ? ['shear'] : [])]],
      ['Moisture and ascent', ['moisture', ...(sky ? ['lift', 'upperMoisture', 'moistureHeight', 'moistureDepth'] : ['bandStrength']),
        'sourceCycle', 'drying']]];
  const groups = [
    ...forcing,
    ...(volume ? [['Initial moisture · applies on restart', ['boundaryHumidity', 'freeHumidity', 'layerHumidity', 'layerVariation',
      ...(wrapped ? ['moistureHeight', 'moistureDepth'] : [])]]] : []),
    ...(sky ? [['Atmospheric profile', ['temperature', 'gradient', 'stability',
      'cap', ...(volume ? ['inversionStrength'] : []), 'freezing']]] : []),
    ['Cloud processes', ['mixing', 'condensation', 'evaporation', ...(sky ? ['rain'] : []),
      ...(volume ? ['convectionFeedback', 'cloudBase'] : [])]],
    ['Appearance', ['opacity']],
  ];
  const scale = document.createElement('p');
  scale.className = 'control-scale';
  scale.textContent = sky
    ? 'Heights use percentages of the model column. Initial relative humidity is a percentage of saturation. Strengths use model scales.'
    : 'Strengths use relative model scales.';
  panel.replaceChildren(scale);
  for (const [title, names] of groups) {
    const group = document.createElement('section');
    group.className = 'control-group';
    const heading = document.createElement('h2');
    heading.textContent = title;
    group.append(heading);
    for (const name of names) {
      const [min, max, step, , , unit] = parameters[name];
      const presentation = wrapped && name === 'moistureHeight'
        ? ['Initial moist-layer altitude', 'Sets the height of the initial moist layer on restart.']
        : wrapped && name === 'moistureDepth'
        ? ['Initial moist-layer half-thickness', 'Sets how far above and below the layer centre the initial humidity tapers.']
        : !volume && sky && name === 'moisture'
        ? ['Surface moisture supply', 'Adds vapour near the ground in the cross-section.']
        : (boundary && edgeControls[name]) || (!volume && flatControls[name]) || controls[name];
      const [caption, explanation] = presentation;
      const directional = name === 'windDirection';
      const label = document.createElement('label');
      label.className = 'slider';
      label.title = explanation;
      const title = document.createElement('span');
      title.textContent = caption;
      const input = document.createElement('input');
      Object.assign(input, { id: name, type: 'range', min: directional ? 1 : min, max, step,
        value: directional ? bearing(preset[name]) : preset[name] });
      const value = document.createElement('output');
      value.htmlFor = name;
      const help = document.createElement('span');
      help.className = 'slider-help';
      help.id = `${name}-help`;
      help.textContent = explanation;
      input.setAttribute('aria-label', caption);
      input.setAttribute('aria-describedby', help.id);
      const showValue = () => {
        value.textContent = display(name, input.valueAsNumber, min, max, unit);
        input.setAttribute('aria-valuetext', value.textContent);
      };
      showValue();
      input.addEventListener('input', () => {
        update(name, directional ? internalWindAngle(input.valueAsNumber) : input.valueAsNumber);
        showValue();
      });
      label.append(title, value, input, help);
      group.append(label);
    }
    panel.append(group);
  }
}
