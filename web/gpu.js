export async function createGpu(canvas, onLost) {
  if (!navigator.gpu) throw new Error('WebGPU requires a supported browser on HTTPS or localhost.');
  const adapter = await navigator.gpu.requestAdapter();
  if (!adapter) throw new Error('No WebGPU adapter is available.');
  const timing = adapter.features.has('timestamp-query');
  const device = await adapter.requestDevice({ requiredFeatures: timing ? ['timestamp-query'] : [] });
  try {
    const context = canvas.getContext('webgpu');
    if (!context) throw new Error('The browser could not create a WebGPU canvas.');
    const format = navigator.gpu.getPreferredCanvasFormat();
    context.configure({ device, format, alphaMode: 'opaque' });
    async function shader(file) {
      const response = await fetch(new URL(file, import.meta.url));
      if (!response.ok) throw new Error('A WebGPU shader could not be loaded.');
      const module = device.createShaderModule({ code: await response.text(), label: file });
      const info = await module.getCompilationInfo();
      const errors = info.messages.filter(message => message.type === 'error');
      if (errors.length) throw new Error(errors.map(error => error.message).join('\n'));
      return module;
    }
    const [computeModule, renderModule, projectModule] = await Promise.all(
      ['./weather.wgsl', './render.wgsl', './project.wgsl'].map(shader));
    const [compute, render, project] = await Promise.all([
      device.createComputePipelineAsync({ layout: 'auto', compute: { module: computeModule, entryPoint: 'tick' } }),
      device.createRenderPipelineAsync({
        layout: 'auto',
        vertex: { module: renderModule, entryPoint: 'vertex' },
        fragment: { module: renderModule, entryPoint: 'fragment', targets: [{ format }] },
      }),
      device.createComputePipelineAsync({ layout: 'auto', compute: { module: projectModule, entryPoint: 'project' } }),
    ]);
    device.lost.then(onLost);
    return gpuWorlds(device, context, compute, render, project, timing);
  } catch (error) {
    device.destroy();
    throw error;
  }
}

function gpuWorlds(device, context, compute, render, project, timing) {
  const uniform = size => device.createBuffer({ size, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const uniforms = Array.from({ length: 4 }, () => uniform(96));
  const inputs = Array.from({ length: 4 }, () => device.createBuffer({
    size: 128 * 32, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
  }));
  const display = uniform(32);
  const packet = new ArrayBuffer(32);
  const integers = new Uint32Array(packet);
  const floats = new Float32Array(packet);
  let inFlight = 0;
  function group(pipeline, buffers) {
    return device.createBindGroup({
      layout: pipeline.getBindGroupLayout(0),
      entries: buffers.map((buffer, binding) => ({ binding, resource: { buffer } })),
    });
  }

  function world({ state, dimensions }) {
    const [width, height, depth] = dimensions;
    const fieldBytes = state.byteLength;
    const storage = (bytes, copy = 0) => device.createBuffer({ size: bytes, usage: GPUBufferUsage.STORAGE | copy });
    const fields = [0, 1].map(() => storage(fieldBytes, GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC));
    const image = storage(width * Math.max(height, depth) * 16);
    device.queue.writeBuffer(fields[0], 0, state);
    const computeGroups = fields.map((field, side) => uniforms.map((buffer, index) =>
      group(compute, [field, fields[side ^ 1], inputs[index], buffer])));
    const projections = fields.map(field => group(project, [field, image, display]));
    const renderGroup = group(render, [image, display]);
    let side = 0;

    return {
      frame(ticks, { opacity, vapour, section, slice }, onComplete, onTiming) {
        if (inFlight >= 2) return false;
        const encoder = device.createCommandEncoder();
        const timer = timing && onTiming ? frameTimer(device) : null;
        ticks.forEach(({ values, brush }, index) => {
          device.queue.writeBuffer(uniforms[index], 0, values);
          if (brush.length) device.queue.writeBuffer(inputs[index], 0, brush);
          const pass = encoder.beginComputePass(timer?.computePass(index, ticks.length));
          pass.setPipeline(compute);
          pass.setBindGroup(0, computeGroups[side][index]);
          pass.dispatchWorkgroups(Math.ceil(width / 8), Math.ceil(height / 8), depth);
          pass.end();
          side ^= 1;
        });
        integers.set([width, height, depth, Number(section), slice, Number(vapour)]);
        floats[6] = opacity;
        device.queue.writeBuffer(display, 0, packet);
        const projection = encoder.beginComputePass();
        projection.setPipeline(project);
        projection.setBindGroup(0, projections[side]);
        projection.dispatchWorkgroups(Math.ceil(width / 8), Math.ceil((section || depth === 1 ? height : depth) / 8));
        projection.end();
        const pass = encoder.beginRenderPass({
          colorAttachments: [{ view: context.getCurrentTexture().createView(), loadOp: 'clear', storeOp: 'store' }],
          timestampWrites: timer?.renderWrites,
        });
        pass.setPipeline(render);
        pass.setBindGroup(0, renderGroup);
        pass.draw(3);
        pass.end();
        timer?.resolve(encoder, ticks.length);
        device.queue.submit([encoder.finish()]);
        inFlight++;
        device.queue.onSubmittedWorkDone().then(onComplete).catch(() => {}).finally(() => inFlight--);
        timer?.read(ticks.length).then(onTiming).catch(() => {});
        return true;
      },
      async snapshot() {
        const buffer = device.createBuffer({ size: fieldBytes, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
        try {
          const encoder = device.createCommandEncoder();
          encoder.copyBufferToBuffer(fields[side], 0, buffer, 0, fieldBytes);
          device.queue.submit([encoder.finish()]);
          await buffer.mapAsync(GPUMapMode.READ);
          return new Float32Array(buffer.getMappedRange().slice(0));
        } finally {
          buffer.destroy();
        }
      },
      destroy() {
        fields.forEach(field => field.destroy());
        image.destroy();
      },
    };
  }
  return { world };
}

function frameTimer(device) {
  const querySet = device.createQuerySet({ type: 'timestamp', count: 4 });
  const resolve = device.createBuffer({ size: 32, usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC });
  const readback = device.createBuffer({ size: 32, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
  return {
    renderWrites: { querySet, beginningOfPassWriteIndex: 2, endOfPassWriteIndex: 3 },
    computePass(index, count) {
      if (index !== 0 && index !== count - 1) return {};
      const timestampWrites = { querySet };
      if (index === 0) timestampWrites.beginningOfPassWriteIndex = 0;
      if (index === count - 1) timestampWrites.endOfPassWriteIndex = 1;
      return { timestampWrites };
    },
    resolve(encoder, count) {
      const first = count ? 0 : 2;
      const bytes = (4 - first) * 8;
      encoder.resolveQuerySet(querySet, first, 4 - first, resolve, 0);
      encoder.copyBufferToBuffer(resolve, 0, readback, first * 8, bytes);
    },
    async read(count) {
      try {
        await readback.mapAsync(GPUMapMode.READ);
        const stamps = new BigUint64Array(readback.getMappedRange());
        return { computeMs: count ? Number(stamps[1] - stamps[0]) / 1e6 : 0,
          renderMs: Number(stamps[3] - stamps[2]) / 1e6 };
      } finally {
        readback.destroy();
        resolve.destroy();
        querySet.destroy();
      }
    },
  };
}
