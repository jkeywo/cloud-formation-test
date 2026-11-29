const cloudFormation = ['NOAA · How Clouds Form', 'https://www.noaa.gov/jetstream/clouds/how-clouds-form'];
const boundaryLayer = ['National Weather Service · Planetary Boundary Layer', 'https://www.weather.gov/source/zhu/ZHU_Training_Page/clouds/planetary_boundary_layer/PBL.html'];
const soundings = ['NOAA · Skew-T Plots', 'https://www.noaa.gov/jetstream/upperair/skew-t-plots'];
const inversion = ['National Weather Service · Temperature Inversions', 'https://www.weather.gov/source/zhu/ZHU_Training_Page/Miscellaneous/inversion/inversion.html'];
const surfaceHeating = ['NASA · Climate and Earth’s Energy Budget', 'https://science.nasa.gov/earth/earth-observatory/climate-and-earths-energy-budget/'];
const heatingPatches = ['NOAA Research Library · Surface Heating and Shallow Cumulus', 'https://repository.library.noaa.gov/view/noaa/71503'];

const details = {
  lift: [
    'Sunlight warms the surface. The surface transfers heat to the air above it, which can become buoyant and rise in thermals.',
    'Higher values add more heat at ground level. The slider uses a relative model scale.',
    surfaceHeating,
  ],
  moisture: [
    'Evaporation transfers liquid water from wet surfaces into the air as vapour. Water also enters the air through transpiration from plants.',
    'Higher values supply more vapour at the ground for the same heating and wetness. The lab represents surface evaporation with a relative rate.',
    ['NOAA · Evaporation and the Water Cycle', 'https://www.nwrfc.noaa.gov/info/water_cycle/hydrology.cgi'],
  ],
  sourceCycle: [
    'As Earth rotates, sunlight and surface heating follow a roughly 24-hour cycle. Heating usually peaks during daylight and weakens at night.',
    'The lab compresses this cycle into simulation seconds. A longer cycle gives each heating phase more ticks.',
    surfaceHeating,
  ],
  thermalVariation: [
    'Different surfaces transfer different amounts of heat to the air. For example, wet ground can spend more of its available energy on evaporation than dry ground.',
    'Higher values concentrate heating in hot patches and leave cooler areas between them.',
    heatingPatches,
  ],
  thermalScale: [
    'The horizontal size of a warm or cool surface patch affects the scale of the air currents above it.',
    'The lab counts heating patches across its domain. Higher values mean more, smaller patches. The count is a model scale.',
    heatingPatches,
  ],
  boundaryHumidity: [
    'The boundary layer is the air closest to the ground. It responds to surface evaporation and turbulent mixing. Relative humidity describes how close the air is to saturation at its temperature.',
    'Sets the starting relative humidity below the inversion. Restart to apply it.',
    boundaryLayer,
  ],
  freeHumidity: [
    'The free atmosphere lies above the boundary layer. Weather balloons measure humidity through both regions and can detect drier or moister air above the boundary layer.',
    'Sets the starting relative humidity above the inversion. Restart to apply it.',
    soundings,
  ],
  layerHumidity: [
    'Moist layers show up on weather-balloon profiles where the dew point approaches the air temperature. Smaller separation means higher relative humidity.',
    'Sets the starting relative humidity at the centre of an optional moist layer. A setting of zero uses the background profile. Restart to apply it.',
    soundings,
  ],
  layerVariation: [
    'A moist layer rarely has uniform humidity. Air currents and mixing redistribute vapour, creating more humid and drier pockets.',
    'Sets the contrast between seeded humidity patches in the initial layer. The contrast is a relative model value. Restart to apply it.',
    soundings,
  ],
  moistureHeight: [
    'A weather-balloon sounding can show a moist layer at a particular height, with drier air above or below it.',
    'Positions the centre of the optional initial moist layer as a percentage of the model column. Restart to apply it.',
    soundings,
  ],
  moistureDepth: [
    'The thickness of a moist layer is the vertical distance between the lower and upper edges of the more humid air.',
    'Sets how far humidity tapers above and below the centre of the initial layer. The slider shows half its thickness as a percentage of the model column. Restart to apply it.',
    soundings,
  ],
  temperature: [
    'Warmer air has a higher saturation vapour pressure. At the same vapour content, warming lowers relative humidity and cooling raises it.',
    'Shifts the lab’s background temperature profile. Warmer settings raise the saturation threshold and shift ice formation higher. The offset uses model units.',
    ['National Weather Service · Humidity and Temperature', 'https://www.weather.gov/lmk/humidity'],
  ],
  gradient: [
    'Air temperature usually falls with altitude. Colder air has a lower saturation vapour pressure, so the vapour needed to reach saturation changes with height.',
    'Higher values make the lab’s saturation threshold decrease more rapidly with height. The slider uses a relative scale for saturation.',
    cloudFormation,
  ],
  stability: [
    'In stable air, a lifted parcel tends to be cooler and denser than its surroundings and sinks back. In unstable air, a warmer parcel keeps rising.',
    'Higher values weaken the lab’s vertical motion driven by buoyancy.',
    ['NOAA · Atmospheric Stability and Parcel Ascent', 'https://www.noaa.gov/jetstream/upperair/severe-weather'],
  ],
  cap: [
    'A temperature inversion is a layer where temperature increases with height. A capping inversion slows thermals that rise into the warmer air.',
    'Sets the altitude of the lab’s inversion, where upward motion weakens, as a percentage of the column.',
    inversion,
  ],
  inversionStrength: [
    'An inversion can be described by the temperature rise through it. Warmer air aloft can make it harder for a rising parcel to stay buoyant.',
    'Higher values increase the warmth above the lab’s inversion and raise the saturation threshold there. The increase uses model units.',
    inversion,
  ],
  freezing: [
    'The freezing level is the height where the temperature first drops below 0 °C. Liquid droplets can remain supercooled above that level.',
    'Sets the reference height for a gradual transition toward ice formation. The air temperature offset also shifts this transition.',
    ['National Weather Service · Freezing Levels and Icing', 'https://www.weather.gov/source/zhu/ZHU_Training_Page/icing_stuff/icing/icing.htm'],
  ],
  mixing: [
    'Turbulent eddies exchange air between nearby regions. Mixing drier air into a cloud can help its droplets evaporate.',
    'Higher values exchange water between nearby cells faster and smooth sharp gradients. The slider is a relative mixing strength.',
    boundaryLayer,
  ],
  condensation: [
    'In supersaturated air, vapour can condense on tiny particles to grow cloud droplets. In cold clouds, vapour can also deposit directly onto ice.',
    'Higher values convert excess vapour to liquid cloud or ice faster. One relative setting represents both processes.',
    ['NOAA GFDL · Clouds and Convection', 'https://www.gfdl.noaa.gov/clouds-and-convection/'],
  ],
  evaporation: [
    'In air below liquid-water saturation, cloud droplets can evaporate. Ice crystals can return directly to vapour by sublimation when air is below ice saturation.',
    'Higher values return suspended cloud water and ice to vapour faster. The slider uses a relative rate.',
    ['Met Office · The Water Cycle', 'https://weather.metoffice.gov.uk/learn-about/weather/how-weather-works/water-cycle'],
  ],
  rain: [
    'Precipitation efficiency describes how much available cloud moisture reaches the surface as precipitation. Some falls out, and some evaporates on the way down.',
    'Higher values turn more cloud water and ice into falling precipitation. The slider controls conversion inside the cloud. The amount that reaches the ground emerges from the simulation.',
    ['Monash University · Convective Precipitation Efficiency Observed in the Tropics (PDF)', 'https://singh.sci.monash.edu/papers/Narsey_2019_precip_efficiency.pdf'],
  ],
  convectionFeedback: [
    'Rising air cools as it expands. Condensation releases latent heat, which can increase buoyancy and strengthen an updraft.',
    'One model slider strengthens expansion cooling, heat exchange during phase changes, and the pressure response to rising air.',
    ['National Weather Service · Thunderstorm Development', 'https://www.weather.gov/fgz/SevereWeather'],
  ],
  cloudBase: [
    'Real cloud bases often form where lifted air cools to saturation. Fog can form at ground level when air there is saturated.',
    'This model setting sets a lower altitude limit for cloud water and ice. Saturation still governs where clouds develop above it.',
    cloudFormation,
  ],
  opacity: [
    'In nature, cloud optical depth describes how much light a cloud blocks along a path through it.',
    'This display setting makes the same simulated cloud look more or less opaque. It changes the rendering only.',
    ['NASA · Changing Global Cloudiness', 'https://science.nasa.gov/earth/earth-observatory/changing-global-cloudiness/'],
  ],
  backend: [
    'A compute backend is a software choice. Numerical models can perform their calculations on a CPU or on a GPU.',
    'The lab uses WebAssembly for the CPU backend and WebGPU for the GPU backend. Both calculate the wrapped atmosphere.',
    ['W3C · WebGPU Specification', 'https://www.w3.org/TR/webgpu/'],
  ],
  size: [
    'Weather models calculate atmospheric conditions on a grid. Finer spacing allows them to represent smaller features and usually costs more to compute.',
    'The lab lists the number of cells across, along, and vertically through its grid. Changing the resolution restarts the atmosphere.',
    ['ECMWF · Grid Point Resolution', 'https://confluence.ecmwf.int/spaces/FUG/pages/673550363/Section+2A.1.1.1+Grid+point+resolution'],
  ],
  seed: [
    'A numerical seed is a software input for repeatable experiments. It selects the starting point of an algorithm that generates variations.',
    'The seed selects the lab’s patterns of humidity, surface heating, and wetness. The same seed and settings reproduce the patterns on restart.',
    ['Cloud Formation Lab · Controls', 'https://github.com/jkeywo/cloud-formation-test#controls'],
  ],
  scenario: [
    'Meteorologists distinguish cloud types by features such as shape and height. Different combinations of moisture, temperature, and stability favour different types.',
    'Load scenario applies starting and environmental conditions for the selected cloud type. The cloud then develops from clear air.',
    ['WMO · International Cloud Atlas', 'https://cloudatlas.wmo.int/en/definitions-of-clouds.html'],
  ],
  'section-depth': [
    'Meteorologists use vertical cross-sections to see how clouds or storms are structured from the ground up.',
    'Moves the viewing plane horizontally through the lab’s 3D atmosphere. The percentage gives the plane’s position across the domain.',
    ['National Weather Service · Radar Reflectivity Cross-Sections', 'https://www.weather.gov/lmk/nws_radar_refl-cross-section'],
  ],
  field: [
    'Water vapour is an invisible gas. Cloud droplets and ice crystals are condensed water. Meteorologists use different satellite bands to study moisture and clouds.',
    'Chooses which simulated field to display. Cloud water shows the condensed cloud, including ice. Vapour shows the moisture field.',
    ['NOAA NESDIS · How to Use Satellite Maps', 'https://www.nesdis.noaa.gov/imagery/interactive-maps/how-use-the-interactive-satellite-maps'],
  ],
};

const dialog = document.getElementById('setting-info');
const heading = dialog.querySelector('h2');
const physical = dialog.querySelector('#setting-info-physical');
const model = dialog.querySelector('#setting-info-model');
const link = dialog.querySelector('a');

dialog.addEventListener('click', event => {
  if (event.target === dialog) dialog.close();
});

export function addSettingInfo(label, name, title = label.textContent) {
  const [physicalText, modelText, [source, url]] = details[name];
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'setting-info-button';
  button.textContent = 'i';
  button.setAttribute('aria-label', 'About ' + title);
  button.setAttribute('aria-haspopup', 'dialog');
  button.setAttribute('aria-controls', dialog.id);
  button.addEventListener('click', () => {
    heading.textContent = title;
    physical.textContent = physicalText;
    model.textContent = modelText;
    link.textContent = source;
    link.href = url;
    dialog.showModal();
  });
  label.after(button);
}
