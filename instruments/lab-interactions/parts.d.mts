export declare const OTHER_SCENES: 'other scenes'
export declare const TOUCH_TARGETS: 'touch targets'
export declare const BAR_WORDMARK: 'bar wordmark'
export declare const TWEAK_PANEL: 'tweak panel'

/** Every case label the gate reports besides `page errors`. */
export declare const labCases: readonly string[]

/** Each part's name and the labels of the cases it runs, each exactly as the gate reports it. */
export declare const labParts: Readonly<Record<'flight' | 'rest', readonly string[]>>

/** Names the one part of `parts` that runs `label`, throwing when no part lists it or it is listed more than once. */
export declare function partOf<Part extends string>(parts: Readonly<Record<Part, readonly string[]>>, label: string): Part
