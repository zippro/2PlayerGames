/**
 * Levels 10-14: Traced from reference screenshots
 * 
 * Image 1 = Level 10: Large complex puzzle ~16×14 grid
 * Image 2 = Level 11: Medium puzzle ~8×10 grid  
 * Image 3 = Level 12: Tall puzzle ~10×16 grid
 * Image 4 = Level 13: Medium puzzle ~8×12 grid
 * Image 5 = Level 14: Large complex puzzle ~12×16 grid
 */

// ── Level 11 (Image 2): 8×10 grid ──
// Grid: columns 0-7, rows 0-9
// Traced arrows from image:
const level11 = {
  id: 11, gridW: 8, gridH: 10,
  arrows: [
    // Top area: long horizontal right arrow across top
    { id: 'a', points: [[2,0], [7,0]] },
    // Left down arrow from top
    { id: 'b', points: [[2,0], [2,1], [0,1], [0,2]] },
    // Upper right area: down arrow
    { id: 'c', points: [[7,0], [7,2], [6,2], [6,1], [4,1]] },
    // Left arrow going left at row 1
    { id: 'd', points: [[4,1], [3,1], [3,2], [1,2]] },
    // Down arrows middle
    { id: 'e', points: [[5,2], [5,3], [4,3]] },
    { id: 'f', points: [[3,3], [3,4], [2,4]] },
    // Right arrow mid
    { id: 'g', points: [[5,3], [5,4], [6,4], [6,3]] },
    // Down arrow
    { id: 'h', points: [[4,4], [4,5], [3,5]] },
    // Left side lower: square loop
    { id: 'i', points: [[0,6], [0,8], [2,8], [2,6], [1,6]] },
    // Center down
    { id: 'j', points: [[3,5], [3,7]] },
    // Right side lower
    { id: 'k', points: [[5,5], [5,6], [7,6], [7,8], [6,8], [6,7], [5,7]] },
    // Bottom right: right arrow
    { id: 'l', points: [[5,5], [6,5], [6,4]] },
    // Arrow going left
    { id: 'm', points: [[7,3], [7,4]] },
  ],
};

// ── Level 13 (Image 4): 8×12 grid ──
const level13 = {
  id: 13, gridW: 8, gridH: 12,
  arrows: [
    // Top left: up arrow
    { id: 'a', points: [[0,5], [0,0]] },
    // Top down arrow
    { id: 'b', points: [[2,0], [2,2]] },
    // Top right area
    { id: 'c', points: [[3,0], [3,2], [5,2], [5,0], [7,0], [7,3]] },
    // Left L-shape
    { id: 'd', points: [[2,2], [0,2], [0,4], [1,4], [1,3], [2,3]] },
    // Middle right arrows
    { id: 'e', points: [[3,4], [5,4]] },
    { id: 'f', points: [[3,5], [7,5]] },
    // Left arrow
    { id: 'g', points: [[5,5], [3,5], [3,6], [1,6]] },
    // Lower section
    { id: 'h', points: [[0,6], [0,8], [2,8], [2,9], [4,9], [4,7], [7,7], [7,9]] },
    // Bottom area
    { id: 'i', points: [[1,8], [1,10], [3,10], [3,9]] },
    { id: 'j', points: [[5,9], [5,11], [3,11]] },
    // Right side
    { id: 'k', points: [[7,4], [7,6], [6,6]] },
    // Bottom right
    { id: 'l', points: [[5,7], [5,9]] },
  ],
};

console.log('Level 11 arrows:', level11.arrows.length);
console.log('Level 13 arrows:', level13.arrows.length);
