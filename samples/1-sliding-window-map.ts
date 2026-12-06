// Longest Repeating Character Replacement: sliding window + Map
// Run "Recursive: Visualize Function" (nothing selected = the first function in the file).
// Try:  s = "ABBA", k = 2        ->  4
//       s = "AABABBA", k = 1     ->  4
// Watch: `freqWindow` fills up, and the left pointer jumps when the window gets too costly.
function characterReplacement(s: string, k: number): number {
  const freqWindow = new Map<string, number>();
  let left = 0;
  let longest = 0;

  for (let right = 0; right < s.length; right++) {
    freqWindow.set(s[right], (freqWindow.get(s[right]) ?? 0) + 1);

    while (right - left + 1 - Math.max(...freqWindow.values()) > k) {
      freqWindow.set(s[left], freqWindow.get(s[left])! - 1);
      left++;
    }
    longest = Math.max(longest, right - left + 1);
  }
  return longest;
}
