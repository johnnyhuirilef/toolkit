export type ZodCompat<T = unknown> = { readonly _output: T; parse(data: unknown): T };
export type Infer<T extends ZodCompat> = T['_output'];
export type InferInput<T extends ZodCompat> = T extends { readonly _input: infer Input }
  ? Input
  : Infer<T>;
