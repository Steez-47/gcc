// What an aisle page is made of. A department holds aisles and an aisle holds
// shelves; each of those is one "bay" to walk past, a labelled row of what is on
// it. A shelf, or anything with nothing inside it, is shown as one list instead.

// New World's Christmas specials department only repeats the specials.
const REPEATS = /cracker deals/i;
// Seasonal departments hold a bit of everything, so they come after the real ones.
const SEASONAL = /christmas|easter|halloween|matariki|valentine/i;

const WORDS = { aisle: ['aisle', 'aisles'], shelf: ['shelf', 'shelves'], department: ['department', 'departments'] };

/** The departments worth walking into: ones that only repeat others are left out and seasonal ones come last. */
export function departmentsOf(tree) {
  // Array.sort is stable: only the seasonal ones move, and keep their order.
  return (tree ?? []).filter((department) => !REPEATS.test(department.name)).sort((a, b) => SEASONAL.test(a.name) - SEASONAL.test(b.name));
}

/** "16 aisles", "1 shelf". */
export const countOf = (number, noun) => `${number.toLocaleString()} ${WORDS[noun][number === 1 ? 0 : 1]}`;

/**
 * The bays for `section`, or null when it should just be a list of products.
 * `tree` is a store's categories: [{ name, value, children: [{ name, value, shelves? }] }].
 *
 * Each bay says what to ask the store for (`query`) and where "See all" goes (`open`).
 * Specials can only be split by department where the store can filter them that way.
 */
export function baysFor(tree, section, { specialsByDepartment = false } = {}) {
  if (!tree?.length || !section) return null;

  if (section.kind === 'specials') {
    if (section.department || !specialsByDepartment) return null;
    const departments = departmentsOf(tree);
    if (departments.length < 2) return null;
    // The multibuy filter carries into each bay, and into the list behind it.
    const only = section.multibuy ? { multibuy: true } : {};
    return {
      noun: 'department',
      label: 'Specials by department',
      bays: departments.map((department) => ({
        id: department.value,
        title: department.name,
        query: { department: department.value, specials: true, ...only },
        open: { kind: 'specials', department: department.value, ...only },
      })),
    };
  }

  if (section.kind !== 'aisle' || !section.department || section.shelf) return null;
  const department = tree.find((entry) => entry.value === section.department);
  if (!department) return null;
  const aisles = department.children ?? [];
  // A department with a single aisle is that aisle: no point showing one bay.
  const aisle = section.aisle ? aisles.find((entry) => entry.value === section.aisle) : aisles.length === 1 ? aisles[0] : null;
  if (section.aisle && !aisle) return null;

  if (!aisle) {
    if (!aisles.length) return null;
    return {
      noun: 'aisle',
      label: `Aisles in ${department.name}`,
      bays: aisles.map((entry) => ({
        id: entry.value,
        title: entry.name,
        query: { department: department.value, aisle: entry.value },
        open: { kind: 'aisle', department: department.value, aisle: entry.value },
      })),
    };
  }

  const shelves = [...new Set(aisle.shelves ?? [])];
  if (shelves.length < 2) return null;
  return {
    noun: 'shelf',
    label: `Shelves in ${aisle.name}`,
    bays: shelves.map((name) => ({
      id: name,
      title: name,
      query: { department: department.value, aisle: aisle.value, shelf: name },
      open: { kind: 'aisle', department: department.value, aisle: aisle.value, shelf: name },
    })),
  };
}
