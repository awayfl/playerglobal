// Shader fills whose bake is deferred to a microtask, so synchronous geometry reads can bake them first.
export const pendingShaderFills: { _flushOpenShaderFill(): void }[] = [];

export function flushPendingShaderFills(): void {
	if (!pendingShaderFills.length)
		return;
	const list = pendingShaderFills.splice(0, pendingShaderFills.length);
	for (let i = 0; i < list.length; i++)
		list[i]._flushOpenShaderFill();
}
