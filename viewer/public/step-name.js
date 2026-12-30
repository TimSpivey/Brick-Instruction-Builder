// A booklet can hold several builds that each start counting at 1 (a sign, then a cabin). Files and saved marks need one number per step,
// so the steps of the second build are 10001, 10002 and so on. Here those are turned back into what is printed on the page.
export const RUN = 10000;
export const numberOf = (step) => (Number.isInteger(step) ? (step - 1) % RUN + 1 : step); // the number on the page
export const buildOf = (step) => (Number.isInteger(step) ? Math.floor((step - 1) / RUN) + 1 : 1);
export const isFirst = (step) => numberOf(step) === 1;
// "step 4", "step 4 of build 2", or the name of a minifigure's step.
export const stepName = (step) => (Number.isInteger(step) ? `step ${numberOf(step)}${buildOf(step) > 1 ? ` of build ${buildOf(step)}` : ''}` : String(step));
// A small picture of a step: 12.1 with its number in the booklet, or 25a for a box without one. Of several boxes, the letters go down the page.
export const smallName = (step, n) => `${numberOf(step)}${Number.isInteger(n) ? '.' : ''}${n}`;
