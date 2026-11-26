export type GpuChoice = "auto" | "webgpu" | "webgl";
export type Backend = "webgpu" | "webgl2";

export const GPU_CHOICES: { value: GpuChoice; label: string }[] = [
  { value: "auto", label: "Auto" },
  { value: "webgpu", label: "WebGPU" },
  { value: "webgl", label: "WebGL2" },
];

/** What the app shows and sends about its graphics: the choice asked for, what is in use and, if they differ, why. */
export interface GpuReport {
  requested: GpuChoice;
  backend: Backend;
  fallback: string | null;
}

export type WebGpuProbe = { available: true } | { available: false; reason: string };

/** Whether `auto` picks WebGPU when the browser offers it; off while tangram.gl's line layers crash the page on WebGPU. */
export const AUTO_USES_WEBGPU = false;

const PARAMETER = "gpu";

/** The choice in a URL query string (`?gpu=webgpu`); anything else means `auto`. */
export function parseGpuChoice(search: string): GpuChoice {
  const value = new URLSearchParams(search).get(PARAMETER);
  return GPU_CHOICES.some((choice) => choice.value === value) ? (value as GpuChoice) : "auto";
}

/** `search` with the choice set, or the parameter removed for `auto`; other parameters stay. */
export function searchWithChoice(search: string, choice: GpuChoice): string {
  const params = new URLSearchParams(search);
  if (choice === "auto") params.delete(PARAMETER);
  else params.set(PARAMETER, choice);
  const text = params.toString();
  return text ? `?${text}` : "";
}

/** A command-line `--backend` value: `webgpu` or `webgl`, or undefined for the app's own choice. */
export function parseBackendOption(value: string | undefined): GpuChoice | undefined {
  if (value === undefined) return undefined;
  if (value === "webgpu" || value === "webgl") return value;
  throw new Error(`--backend must be webgpu or webgl, not "${value}"`);
}

interface WebGpuNavigator {
  gpu?: { requestAdapter(): Promise<unknown | null> };
}

/** Whether this browser can give WebGPU an adapter, and if not, why. */
export async function probeWebGpu(navigatorLike: WebGpuNavigator, secureContext: boolean): Promise<WebGpuProbe> {
  if (!navigatorLike.gpu) {
    return { available: false, reason: secureContext ? "this browser has no WebGPU" : "not a secure context" };
  }
  try {
    return (await navigatorLike.gpu.requestAdapter()) ? { available: true } : { available: false, reason: "no GPU adapter" };
  } catch (error) {
    return { available: false, reason: `the adapter request failed: ${message(error)}` };
  }
}

/** The device type to create and, when it is not the one asked for, the reason. */
export interface GpuPlan {
  requested: GpuChoice;
  type: "webgpu" | "webgl";
  fallback: string | null;
}

export function planGpu(requested: GpuChoice, probe: WebGpuProbe, autoUsesWebGpu = AUTO_USES_WEBGPU): GpuPlan {
  if (requested === "webgl") return { requested, type: "webgl", fallback: null };
  if (!probe.available) return { requested, type: "webgl", fallback: `WebGPU unavailable: ${probe.reason}` };
  if (requested === "auto" && !autoUsesWebGpu) {
    return { requested, type: "webgl", fallback: "auto uses WebGL2 for now; choose WebGPU to try it" };
  }
  return { requested, type: "webgpu", fallback: null };
}

/** The plan after the WebGPU device could not be created. */
export function planAfterDeviceFailure(plan: GpuPlan, error: unknown): GpuPlan {
  return { ...plan, type: "webgl", fallback: `WebGPU device creation failed: ${message(error)}` };
}

/** The report for the device that exists: its type decides the backend, the plan explains why it is not the one asked for. */
export function reportGpu(plan: GpuPlan, deviceType: string): GpuReport {
  const backend: Backend = deviceType === "webgpu" ? "webgpu" : "webgl2";
  return { requested: plan.requested, backend, fallback: backend === "webgpu" ? null : plan.fallback };
}

function message(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  return text.split("\n")[0];
}
