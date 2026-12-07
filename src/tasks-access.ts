// Temporary setup gate. Set enabled to false to remove the PIN screen.
// This is a UI gate; normal account authentication still applies.
export const tasksConstructionGate = {
  enabled: true,
  pin: '1234',
} as const
