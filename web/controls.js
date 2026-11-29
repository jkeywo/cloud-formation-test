import { parameters } from './model.js';
import { addSettingInfo } from './setting-info.js';

const captions = {
  moisture: 'Ground evaporation',
  mixing: 'Turbulent mixing',
  condensation: 'Condensation rate',
  evaporation: 'Cloud evaporation rate',
  lift: 'Solar ground heating',
  gradient: 'Saturation decrease with height',
  opacity: 'Cloud opacity',
  stability: 'Atmospheric stability',
  cap: 'Inversion height',
  temperature: 'Air temperature offset',
  freezing: 'Reference freezing level',
  rain: 'Precipitation efficiency',
  moistureHeight: 'Initial moist-layer altitude',
  moistureDepth: 'Initial moist-layer half-thickness',
  sourceCycle: 'Day–night cycle duration',
  thermalVariation: 'Surface heating contrast',
  convectionFeedback: 'Moist convection feedback',
  thermalScale: 'Surface heating patch scale',
  inversionStrength: 'Inversion strength',
  boundaryHumidity: 'Boundary-layer relative humidity',
  freeHumidity: 'Free-atmosphere relative humidity',
  layerHumidity: 'Initial moist-layer humidity',
  layerVariation: 'Initial moist-layer humidity contrast',
  cloudBase: 'Minimum cloud altitude',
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
      const slider = document.createElement('div');
      slider.className = 'slider';
      const title = document.createElement('div');
      title.className = 'setting-title';
      const label = document.createElement('label');
      label.htmlFor = name;
      label.textContent = captions[name];
      title.append(label);
      addSettingInfo(label, name);
      const input = document.createElement('input');
      Object.assign(input, { id: name, type: 'range', min, max, step, value: preset[name] });
      const value = document.createElement('output');
      value.htmlFor = name;
      const showValue = () => {
        value.textContent = display(name, input.valueAsNumber, min, max, unit);
        input.setAttribute('aria-valuetext', value.textContent);
      };
      showValue();
      input.addEventListener('input', () => {
        update(name, input.valueAsNumber);
        showValue();
      });
      slider.append(title, value, input);
      group.append(slider);
    }
    panel.append(group);
  }
}
