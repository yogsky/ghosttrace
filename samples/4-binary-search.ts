// Binary search: two pointers closing in on the target
// Try:  nums = [-1, 0, 3, 5, 9, 12], target = 9    ->  4
//       nums = [-1, 0, 3, 5, 9, 12], target = 2    ->  -1
// Watch: `lo` and `hi` squeeze toward each other; `mid` is recomputed every loop.
function search(nums: number[], target: number): number {
  let lo = 0;
  let hi = nums.length - 1;
  while (lo <= hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (nums[mid] === target) return mid;
    if (nums[mid] < target) lo = mid + 1;
    else hi = mid - 1;
  }
  return -1;
}
