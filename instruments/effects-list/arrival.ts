// The key ring's arrival — with `?hang`, its code waits for `release()`, as a
// download that hangs does.

let resolveArrival = () => {}

export const release = () => resolveArrival()

export const arrival: Promise<void> = new URLSearchParams(location.search).has('hang')
  ? new Promise((resolve) => { resolveArrival = resolve })
  : Promise.resolve()
