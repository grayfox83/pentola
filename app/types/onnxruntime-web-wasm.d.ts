declare module "onnxruntime-web/wasm" {
  export const env: {
    wasm: {
      numThreads?: number;
      proxy?: boolean;
      wasmPaths?: string | { wasm?: string; mjs?: string };
    };
  };

  export class Tensor {
    constructor(
      type: string,
      data: BigInt64Array | Float32Array | number[],
      dims?: readonly number[],
    );
    readonly data: Float32Array | BigInt64Array | Int32Array | Uint8Array;
  }

  export class InferenceSession {
    static create(buffer: Uint8Array | ArrayBuffer): Promise<InferenceSession>;
    run(
      feeds: Record<string, Tensor>,
    ): Promise<Record<string, Tensor>>;
  }
}

