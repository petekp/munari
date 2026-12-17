/** Each part's name and the labels of the cases it runs, each exactly as the gate reports it. */
export declare const labParts: Readonly<Record<'flight' | 'rest', readonly string[]>>

/** Names the one part of `parts` that runs `label`, throwing when none or several do. */
export declare function partOf<Part extends string>(parts: Readonly<Record<Part, readonly string[]>>, label: string): Part
