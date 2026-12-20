// Record events — the events of one kind a mode page recorded, in order.

export const of = (record, kind) => record.events.filter((event) => event.k === kind)
