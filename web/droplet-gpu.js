import { dropletConfigBytes } from './droplet-model.js';

export async function initDropletGpu(onLost) {
  if (!navigator.gpu) throw new Error('WebGPU is unavailable.');
  const adapter = await navigator.gpu.requestAdapter();
  if (!adapter) throw new Error('No WebGPU adapter is available.');
  const device = await adapter.requestDevice();
  try {
    const response = await fetch(new URL('./droplets.wgsl', import.meta.url));
    if (!response.ok) throw new Error('The droplet compute shader could not load.');
    const module = device.createShaderModule({ code: await response.text() });
    const info = await module.getCompilationInfo();
    const errors = info.messages.filter(message => message.type === 'error');
    if (errors.length) throw new Error(errors.map(error => error.message).join(' '));
    const pipeline = await device.createComputePipelineAsync({ layout: 'auto',
      compute: { module, entryPoint: 'advance' } });
    const engine = { world };
    device.lost.then(() => onLost(engine));
    return engine;

    function world(initial, width, height) {
      const size = initial.byteLength;
      const buffer = (size, usage) => device.createBuffer({ size, usage });
      const fields = Array.from({ length: 2 }, () =>
        buffer(size, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST));
      const uniform = buffer(dropletConfigBytes, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST);
      const readback = buffer(size, GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST);
      const groups = fields.map((first, i) => device.createBindGroup({
        layout: pipeline.getBindGroupLayout(0),
        entries: [first, fields[1 - i], uniform].map((buffer, binding) => ({ binding, resource: { buffer } })),
      }));
      device.queue.writeBuffer(fields[0], 0, initial);
      let side = 0;
      return {
        async step(config) {
          device.queue.writeBuffer(uniform, 0, config);
          const encoder = device.createCommandEncoder();
          const pass = encoder.beginComputePass();
          pass.setPipeline(pipeline);
          pass.setBindGroup(0, groups[side]);
          pass.dispatchWorkgroups(Math.ceil(width / 8), Math.ceil(height / 8));
          pass.end();
          side = 1 - side;
          encoder.copyBufferToBuffer(fields[side], 0, readback, 0, size);
          device.queue.submit([encoder.finish()]);
          await readback.mapAsync(GPUMapMode.READ);
          const result = new Uint32Array(readback.getMappedRange().slice(0));
          readback.unmap();
          return result;
        },
        destroy() {
          for (const resource of [...fields, uniform, readback]) resource.destroy();
        },
      };
    }
  } catch (error) {
    device.destroy();
    throw error;
  }
}
