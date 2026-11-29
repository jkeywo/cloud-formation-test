const cloudFormation = ['NOAA · How Clouds Form', 'https://www.noaa.gov/jetstream/clouds/how-clouds-form'];
const boundaryLayer = ['National Weather Service · Planetary Boundary Layer', 'https://www.weather.gov/source/zhu/ZHU_Training_Page/clouds/planetary_boundary_layer/PBL.html'];
const soundings = ['NOAA · Skew-T Plots', 'https://www.noaa.gov/jetstream/upperair/skew-t-plots'];
const inversion = ['National Weather Service · Temperature Inversions', 'https://www.weather.gov/source/zhu/ZHU_Training_Page/Miscellaneous/inversion/inversion.html'];
const surfaceHeating = ['NASA · Climate and Earth’s Energy Budget', 'https://science.nasa.gov/earth/earth-observatory/climate-and-earths-energy-budget/'];
const heatingPatches = ['NOAA Research Library · Surface Heating and Shallow Cumulus', 'https://repository.library.noaa.gov/view/noaa/71503'];
const parcelAscent = ['NOAA · Atmospheric Stability and Parcel Ascent', 'https://www.noaa.gov/jetstream/upperair/severe-weather'];
const warmRain = ['NOAA · Precipitation', 'https://www.noaa.gov/jetstream/atmosphere/precipitation'];
const winterPrecip = ['National Weather Service · Winter precipitation', 'https://www.weather.gov/lmk/winter-precip'];
const radiationFog = ['National Weather Service · Radiation fog', 'https://www.weather.gov/safety/fog-radiation'];
const relativeHumidity = ['National Weather Service · Humidity', 'https://www.weather.gov/lmk/humidity'];
const sunlightScattering = ['NASA · Crepuscular Rays and Light Scattering', 'https://science.nasa.gov/earth/earth-observatory/crepuscular-rays-and-light-scattering-150090/'];

const details = {
  lift: [
    'Sunlight warms the surface. The surface transfers heat to the air above it, which can become buoyant and rise in thermals.',
    'Higher values add more heat at ground level. The slider uses a relative model scale.',
    surfaceHeating,
  ],
  moisture: [
    'Evaporation transfers liquid water from wet surfaces into the air as vapour. Water also enters the air through transpiration from plants.',
    'Higher values supply more vapour for the same heating, ground wetness, and humidity deficit. Evaporation slows as air at the surface approaches saturation.',
    ['NOAA · Evaporation and the Water Cycle', 'https://www.nwrfc.noaa.gov/info/water_cycle/hydrology.cgi'],
  ],
  sourceCycle: [
    'As Earth rotates, sunlight and surface heating follow a roughly 24-hour cycle. Heating usually peaks during daylight and weakens at night.',
    'A longer cycle slows the changes in surface heating and the evolution of heating and wetness patterns. The duration is in simulation seconds.',
    surfaceHeating,
  ],
  thermalVariation: [
    'Different surfaces transfer different amounts of heat to the air. For example, wet ground can spend more of its available energy on evaporation than dry ground.',
    'Higher values concentrate heating in hot patches and leave cooler areas between them.',
    heatingPatches,
  ],
  thermalScale: [
    'The horizontal size of a warm or cool surface patch affects the scale of the air currents above it.',
    'Sets the spatial frequency of the heating pattern across the model’s width. Higher values make hot and cool patches smaller on average.',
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
    'Sets the starting relative humidity at the centre of an optional layer. Above 100% starts supersaturated relative to liquid water. Zero uses the background profile. Restart to apply it.',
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
    'Higher values damp vertical motion driven by buoyancy. This is a model coefficient separate from the background temperature and saturation profiles.',
    parcelAscent,
  ],
  cap: [
    'A temperature inversion is a layer where temperature increases with height. A capping inversion slows thermals that rise into the warmer air.',
    'Sets where the inversion warms the air and weakens updrafts. It also sets the starting transition between boundary-layer and free-atmosphere humidity.',
    inversion,
  ],
  inversionStrength: [
    'An inversion can be described by the temperature rise through it. Warmer air aloft can make it harder for a rising parcel to stay buoyant.',
    'Higher values warm the air above the inversion, raise its saturation threshold, and weaken updrafts through it. A setting of zero removes the inversion’s warming and damping.',
    inversion,
  ],
  freezing: [
    'The freezing level is the height where the temperature first drops below 0 °C. Liquid droplets can remain supercooled above that level.',
    'Sets the reference height for a gradual transition toward ice formation. The background temperature offset and local heating and cooling shift where that transition occurs.',
    ['National Weather Service · Freezing Levels and Icing', 'https://www.weather.gov/source/zhu/ZHU_Training_Page/icing_stuff/icing/icing.htm'],
  ],
  mixing: [
    'Turbulent eddies exchange air between nearby regions. Mixing drier air into a cloud can help its droplets evaporate.',
    'Higher values exchange moisture and heat between nearby cells faster. The model also has a small fixed amount of background diffusion.',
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
    'Cloud droplets and ice particles can grow large enough to fall. Some of that precipitation evaporates before it reaches the ground.',
    'Higher values turn more suspended water into rain and snow. Hail grows when ice or falling rain encounters supercooled cloud droplets in a strong updraft.',
    ['NOAA · Precipitation', 'https://www.noaa.gov/jetstream/atmosphere/precipitation'],
  ],
  convectionFeedback: [
    'Air expands and cools as it rises into lower pressure. Sinking air is compressed and warms. As a moist parcel cools toward its dew point, droplets can form.',
    'Higher values strengthen the model’s cooling in rising air and warming in sinking air.',
    parcelAscent,
  ],
  latentHeat: [
    'Condensation and deposition release heat to the air. Evaporation and sublimation take up heat. Heating from condensation can strengthen an updraft.',
    'Higher values strengthen the temperature changes when vapour becomes cloud water or ice and when it returns to vapour.',
    ['National Weather Service · Thunderstorm Development', 'https://www.weather.gov/fgz/SevereWeather'],
  ],
  opacity: [
    'In nature, cloud optical depth describes how much light a cloud blocks along a path through it.',
    'This display setting makes the same simulated cloud look more or less opaque. It changes the rendering only.',
    ['NASA · Changing Global Cloudiness', 'https://science.nasa.gov/earth/earth-observatory/changing-global-cloudiness/'],
  ],
  backend: [
    'A compute backend is a software choice. Numerical models can perform their calculations on a CPU or on a GPU.',
    'The lab starts on WebGPU when available and falls back to CPU with WebAssembly. You can choose either backend here.',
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
  'dynamic-lighting': [
    'Clouds block part of the sunlight. Light scattered by the surrounding air makes the illuminated and shaded regions visible as crepuscular rays.',
    'Adds atmospheric scattering, light shafts, cloud shadows, and a rainbow where sunlit rain intersects the viewing angle. It changes the display only.',
    sunlightScattering,
  ],
  'sun-angle': [
    'The Sun rises and sets on opposite sides of the sky. At low angles, sunlight travels farther through the air, which scatters more of its blue light.',
    'Moves the Sun along an illustrative arc from sunrise at 0° through noon at 90° to sunset at 180°.',
    sunlightScattering,
  ],
  field: [
    'Water vapour is an invisible gas. Cloud droplets and ice crystals are condensed water. Meteorologists use different satellite bands to study moisture and clouds.',
    'Cloud water includes suspended cloud and falling precipitation. Precipitation isolates rain, snow and hail. Vapour shows the moisture field.',
    ['NOAA NESDIS · How to Use Satellite Maps', 'https://www.nesdis.noaa.gov/imagery/interactive-maps/how-use-the-interactive-satellite-maps'],
  ],
  'droplets-backend': [
    'A compute backend determines where the simulation runs its calculations.',
    'WebGPU and the JavaScript CPU backend apply the same rules to the same grid. The lab falls back to CPU if WebGPU is unavailable.',
    ['W3C · WebGPU Specification', 'https://www.w3.org/TR/webgpu/'],
  ],
  'droplets-size': [
    'A model grid divides space into cells so the model can track changes at each location.',
    'Sets the number of cells in the vertical slice. Each cell can hold one particle with liquid water, ice, or both. Changing resolution restarts the simulation.',
    ['ECMWF · Grid Point Resolution', 'https://confluence.ecmwf.int/spaces/FUG/pages/673550363/Section+2A.1.1.1+Grid+point+resolution'],
  ],
  'droplets-seed': [
    'A seed lets a numerical experiment reproduce the same pattern of variation.',
    'Sets the cloud environment, initial droplets, and sequence of collision and activation draws. Changing it restarts the simulation.',
    ['Cloud Formation Lab · Cloud Droplets', 'https://github.com/jkeywo/cloud-formation-test#cloud-droplets'],
  ],
  'droplets-scenario': [
    'Humidity, temperature and air motion determine whether water forms suspended droplets, rain, snow or fog.',
    'Load scenario applies a set of slider values and restarts the slice. All five scenarios use the same local rules.',
    cloudFormation,
  ],
  'droplets-humidity': [
    'When relative humidity exceeds 100%, air is supersaturated and liquid droplets can grow by condensation.',
    'Sets the relative humidity of the air supplied to the cloud core. The model allows strong supersaturation so growth is visible over a short run.',
    relativeHumidity,
  ],
  'droplets-subcloud': [
    'Falling droplets evaporate more readily in drier air below the base of a cloud.',
    'Sets the relative humidity of the surrounding air before any surface cooling. Dry air can evaporate rain or sublimate snow.',
    relativeHumidity,
  ],
  'droplets-temperature': [
    'Temperature affects how much vapour saturates the air and whether falling ice melts before reaching the surface.',
    'Sets the baseline air temperature at the bottom of the slice. The background cools upward, and Surface cooling can cool the lowest part of that profile further.',
    winterPrecip,
  ],
  'droplets-cooling': [
    'The ground can cool overnight and bring the air just above it to its dew point, forming radiation fog.',
    'Applies cooling to the lowest quarter of the slice, strongest at the surface. It lowers the saturation threshold while the incoming vapour supply stays the same.',
    radiationFog,
  ],
  'droplets-updraft': [
    'An updraft can carry small cloud droplets upward. Larger drops fall faster and can overcome it.',
    'Sets the strength of upward motion in the cloud on a model scale.',
    warmRain,
  ],
  'droplets-turbulence': [
    'Turbulent eddies stir air and help bring droplets together.',
    'Higher values move droplets sideways more often, giving them more opportunities to collide with neighbours.',
    ['NOAA Research Library · Cloud and Precipitation Microphysics', 'https://repository.library.noaa.gov/view/noaa/54146'],
  ],
  'droplets-nuclei': [
    'Suspended particles can provide surfaces for droplets or ice crystals to form.',
    'Sets the initial particle density and how often new droplets or cold ice crystals form in supersaturated cells.',
    winterPrecip,
  ],
  'droplets-condensation': [
    'In supersaturated air, vapour can condense onto liquid droplets or deposit directly onto ice crystals.',
    'Sets how quickly droplets and crystals take up excess vapour. The model uses separate saturation thresholds for liquid water and ice.',
    winterPrecip,
  ],
  'droplets-evaporation': [
    'In dry air, liquid water can evaporate and ice can sublimate directly to vapour.',
    'Sets how quickly droplets and ice crystals shrink in undersaturated cells. The released vapour stays in the cell.',
    winterPrecip,
  ],
  'droplets-coalescence': [
    'Droplets can coalesce on collision, and ice crystals can stick together to form snowflakes.',
    'Sets the chance that particles stick when they collide. The combined particle carries the liquid and ice mass of both.',
    winterPrecip,
  ],
  'droplets-supply': [
    'Clouds exchange air and water vapour with their surroundings as air flows through them.',
    'Sets how quickly the slice exchanges vapour with its prescribed environment. Zero closes this exchange.',
    cloudFormation,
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
