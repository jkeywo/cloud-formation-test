import { parameters } from './model.js';

const controls = {
  moisture: ['Ground evaporation', 'Adds water vapour at the surface. Higher values increase the supply from the same ground conditions.'],
  mixing: ['Turbulent mixing', 'Higher values mix water across neighbouring cells more quickly, smoothing sharp gradients.'],
  condensation: ['Condensation rate', 'Higher values turn excess vapour into cloud water or ice faster once the air reaches saturation.'],
  evaporation: ['Cloud evaporation rate', 'Higher values return cloud water and ice to vapour faster in air below saturation.'],
  lift: ['Solar ground heating', 'Stronger heating supplies more warmth at the surface and can drive stronger thermals.'],
  gradient: ['Saturation decrease with height', 'Higher values reduce the amount of vapour needed to reach saturation aloft, as in a colder upper atmosphere.'],
  opacity: ['Cloud opacity', 'Changes the display opacity of existing clouds.'],
  stability: ['Atmospheric stability', 'Higher stability weakens vertical motion driven by buoyancy.'],
  cap: ['Inversion height', 'Raises or lowers the layer that limits rising thermals.'],
  temperature: ['Air temperature offset', 'Warmer air needs more vapour to reach saturation and raises the altitude where ice starts forming.'],
  freezing: ['Reference freezing level', 'Raises or lowers the onset of ice formation. The air temperature offset also shifts this level.'],
  rain: ['Precipitation efficiency', 'Higher values convert cloud water to rain more readily. They also increase precipitation from ice.'],
  moistureHeight: ['Initial moist-layer altitude', 'Sets the height of the initial moist layer on restart.'],
  moistureDepth: ['Initial moist-layer half-thickness', 'Sets how far above and below the layer centre the initial humidity tapers.'],
  sourceCycle: ['Day–night cycle duration', 'Sets how many simulation seconds one heating cycle lasts.'],
  thermalVariation: ['Surface heating contrast', 'Concentrates surface heating into hot patches separated by cooler ground.'],
  convectionFeedback: ['Moist convection feedback', 'Strengthens expansion cooling in updrafts, heat exchange during phase changes, and the pressure response to rising air.'],
  thermalScale: ['Surface heating patch scale', 'More patches across the domain produce smaller thermals.'],
  inversionStrength: ['Inversion strength', 'Increases the warmth of the air above the inversion and makes saturation harder there.'],
  boundaryHumidity: ['Boundary-layer relative humidity', 'Sets the initial relative humidity below the inversion. Restart to apply.'],
  freeHumidity: ['Free-atmosphere relative humidity', 'Sets the initial relative humidity above the inversion. Restart to apply.'],
  layerHumidity: ['Initial moist-layer humidity', 'Sets the reference relative humidity at the moist-layer centre on restart. Zero uses the background profile.'],
  layerVariation: ['Initial moist-layer humidity contrast', 'Sets how much the initial moist layer varies between patches. Restart to apply.'],
  cloudBase: ['Minimum cloud altitude', 'Sets the model’s lower bound for visible cloud. Saturation determines where cloud forms above it.'],
};

const percentageControls = new Set(['cloudBase', 'cap', 'freezing', 'moistureHeight', 'moistureDepth',
  'boundaryHumidity', 'freeHumidity', 'layerHumidity']);
const relativeControls = new Set(['moisture', 'mixing', 'condensation', 'evaporation', 'lift', 'gradient',
  'stability', 'rain', 'thermalVariation', 'convectionFeedback', 'inversionStrength', 'layerVariation']);
const percent = fraction => `${Number((100 * fraction).toFixed(1))}%`;

function display(name, value, min, max, unit) {
  if (percentageControls.has(name)) return percent(value);
  if (relativeControls.has(name)) return percent((value - min) / (max - min));
  if (name === 'thermalScale') return `${value} patches across`;
  if (name === 'temperature' && value > 0) return '+' + value;
  return value + unit;
}

export function buildWeatherControls(panel, { preset, update }) {
  const groups = [
    ['Surface forcing', ['lift', 'moisture', 'sourceCycle', 'thermalVariation', 'thermalScale']],
    ['Initial moisture', ['boundaryHumidity', 'freeHumidity', 'layerHumidity', 'layerVariation',
      'moistureHeight', 'moistureDepth']],
    ['Atmospheric profile', ['temperature', 'gradient', 'stability', 'cap', 'inversionStrength', 'freezing']],
    ['Cloud processes', ['mixing', 'condensation', 'evaporation', 'rain', 'convectionFeedback', 'cloudBase']],
    ['Appearance', ['opacity']],
  ];
  const scale = document.createElement('p');
  scale.className = 'control-scale';
  scale.textContent = 'Heights use percentages of the model column. Initial relative humidity is a percentage of saturation. Strengths use model scales.';
  panel.replaceChildren(scale);
  for (const [title, names] of groups) {
    const group = document.createElement('section');
    group.className = 'control-group';
    const heading = document.createElement('h2');
    heading.textContent = title;
    group.append(heading);
    for (const name of names) {
      const [min, max, step, , unit] = parameters[name];
      const [caption, explanation] = controls[name];
      const label = document.createElement('label');
      label.className = 'slider';
      label.title = explanation;
      const title = document.createElement('span');
      title.textContent = caption;
      const input = document.createElement('input');
      Object.assign(input, { id: name, type: 'range', min, max, step, value: preset[name] });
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
        update(name, input.valueAsNumber);
        showValue();
      });
      label.append(title, value, input, help);
      group.append(label);
    }
    panel.append(group);
  }
}
