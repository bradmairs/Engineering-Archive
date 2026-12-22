/** The 1 to 5 condition scale. Always shown with its number and word, never colour alone. */
export const CONDITIONS = [
  { value: 1, label: "Very good", className: "bg-green-100 text-green-800 dark:bg-green-950/60 dark:text-green-300" },
  { value: 2, label: "Good", className: "bg-lime-100 text-lime-800 dark:bg-lime-950/60 dark:text-lime-300" },
  { value: 3, label: "Fair", className: "bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300" },
  { value: 4, label: "Poor", className: "bg-orange-100 text-orange-800 dark:bg-orange-950/60 dark:text-orange-300" },
  { value: 5, label: "Very poor", className: "bg-red-100 text-red-800 dark:bg-red-950/60 dark:text-red-300" },
];
export const conditionOf = (value: number | null) => CONDITIONS.find((c) => c.value === value);
