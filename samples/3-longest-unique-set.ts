// Longest Substring Without Repeating Characters: sliding window + Set
// Try:  s = "abcabcbb"   ->  3
//       s = "pwwkew"     ->  3
// Watch: the Set shrinks from the left whenever the next character is already inside it.
function lengthOfLongestSubstring(s: string): number {
  const chars = new Set<string>();
  let left = 0;
  let best = 0;
  for (let right = 0; right < s.length; right++) {
    while (chars.has(s[right])) {
      chars.delete(s[left]);
      left++;
    }
    chars.add(s[right]);
    best = Math.max(best, right - left + 1);
  }
  return best;
}
