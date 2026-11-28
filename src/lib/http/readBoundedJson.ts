export const readBoundedJson = async (request: Request, maxBytes: number) => {
	const reader = request.body?.getReader();
	if (!reader) return { status: 400 } as const;

	const bytes = new Uint8Array(maxBytes);
	let size = 0;
	try {
		for (;;) {
			const { done, value } = await reader.read();
			if (done) break;
			if (size + value.byteLength > maxBytes) {
				void reader.cancel().catch(() => {});
				return { status: 413 } as const;
			}
			bytes.set(value, size);
			size += value.byteLength;
		}
		const body: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, size)));
		return { status: 200, body } as const;
	} catch {
		return { status: 400 } as const;
	} finally {
		reader.releaseLock();
	}
};
