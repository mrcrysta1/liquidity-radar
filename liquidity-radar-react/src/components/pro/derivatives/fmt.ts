// Tiny formatting helpers shared by the Derivatives cards.
export const hhmm = (t: number) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })

export const signCls = (v: number) => (v > 0 ? 'pro-up' : v < 0 ? 'pro-down' : '')
