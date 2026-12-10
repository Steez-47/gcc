// Sums about the page's layout that are worth testing. The interface imports this.

/** How many shelf columns of at least `minCell` fit across `room`. */
export const columnsFor = (room, gap, minCell) => Math.max(1, Math.floor((room + gap) / (minCell + gap)));
