import { Vector3D } from '@awayjs/core';
import { PickingCollision, RaycastPicker } from '@awayjs/view';

// Shader fills whose bake is deferred to a microtask, so synchronous geometry reads can bake them first.
export const pendingShaderFills: { _flushOpenShaderFill(): void }[] = [];

export function flushPendingShaderFills(): void {
	if (!pendingShaderFills.length)
		return;
	const list = pendingShaderFills.splice(0, pendingShaderFills.length);
	for (let i = 0; i < list.length; i++)
		list[i]._flushOpenShaderFill();
}

let pickingHookInstalled = false;

// Mouse and touch picking enter the AwayJS raycast picker directly.
export function installShaderFillPickingHook(): void {
	if (pickingHookInstalled)
		return;
	pickingHookInstalled = true;

	const proto = RaycastPicker.prototype;
	const getViewCollision = proto.getViewCollision;
	proto.getViewCollision = function (this: RaycastPicker, x: number, y: number,
		shapeFlag?: boolean, startingCollision?: PickingCollision) {
		if (pendingShaderFills.length)
			flushPendingShaderFills();
		return getViewCollision.call(this, x, y, shapeFlag, startingCollision);
	};

	const getCollision = proto.getCollision;
	proto.getCollision = function (this: RaycastPicker, rayPosition: Vector3D, rayDirection: Vector3D,
		shapeFlag?: boolean, startingCollision?: PickingCollision) {
		if (pendingShaderFills.length)
			flushPendingShaderFills();
		return getCollision.call(this, rayPosition, rayDirection, shapeFlag, startingCollision);
	};
}
