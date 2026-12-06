// Fibonacci with memoization: recursion + a Map shared through a closure
// Try:  n = 6   ->  8
//       n = 10  ->  55
// Watch: the call stack grows with each recursive call, and `memo` stops repeated work.
function fib(n: number): number {
  const memo = new Map<number, number>();

  function go(k: number): number {
    if (k < 2) return k;
    const cached = memo.get(k);
    if (cached !== undefined) return cached;
    const value = go(k - 1) + go(k - 2);
    memo.set(k, value);
    return value;
  }

  return go(n);
}
