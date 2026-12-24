// `parse` returns the output of the schema it is called on, so a generic schema keeps its own type.
// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type alias cannot use `this`
export interface ZodCompat<T = unknown> {
  readonly _output: T;
  parse(data: unknown): this['_output'];
}
export type Infer<T extends ZodCompat> = T['_output'];
export type InferInput<T extends ZodCompat> = T extends { readonly _input: infer Input }
  ? Input
  : Infer<T>;
