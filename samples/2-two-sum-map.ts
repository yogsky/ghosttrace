// Two Sum: Map of value -> index
// Try:  nums = [2, 7, 11, 15], target = 9     ->  [0, 1]
//       nums = [3, 2, 4], target = 6          ->  [1, 2]
// Watch: `seen` grows by one entry per step until the complement is found.
function twoSum(nums: number[], target: number): number[] {
  const seen = new Map<number, number>();
  for (let i = 0; i < nums.length; i++) {
    const need = target - nums[i];
    if (seen.has(need)) return [seen.get(need)!, i];
    seen.set(nums[i], i);
  }
  return [];
}
