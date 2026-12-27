import type { PortCall } from './fake-run-ports.ts';

// Records each call of a fake port before running it.
export const wrap = <Port extends object>({
  name,
  port,
  calls,
}: {
  name: string;
  port: Port;
  calls: PortCall[];
}): Port =>
  Object.fromEntries(
    Object.entries(port).map(([method, implementation]) => [
      method,
      (input: unknown) => {
        calls.push({ name: `${name}.${method}`, input });

        return (implementation as (input: unknown) => unknown)(input);
      },
    ]),
  ) as Port;
