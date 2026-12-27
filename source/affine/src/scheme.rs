//! Zariski incidence on finite windows of Spec(Z). A window may include
//! the generic point (0) alongside the closed points (p).

// The frequently reused small windows need one lookup per label. This
// table validates the labels a caller supplies, never selecting events.
const SMALL_PRIMES: [bool; 1024] = {
    let mut prime = [true; 1024];
    prime[0] = false;
    prime[1] = false;
    let mut p = 2;
    while p * p < prime.len() {
        if prime[p] {
            let mut multiple = p * p;
            while multiple < prime.len() {
                prime[multiple] = false;
                multiple += p;
            }
        }
        p += 1;
    }
    prime
};

fn is_prime(p: u64) -> bool {
    if p < SMALL_PRIMES.len() as u64 {
        return SMALL_PRIMES[p as usize];
    }
    if p % 2 == 0 {
        return false;
    }
    // The first nine prime bases are deterministic in the JS safe-integer
    // range (Jiang & Deng, https://arxiv.org/abs/1207.0063). Widen before
    // multiplying so even the largest label has exact residues.
    let s = (p - 1).trailing_zeros();
    let modulus = u128::from(p);
    [2u128, 3, 5, 7, 11, 13, 17, 19, 23]
        .into_iter()
        .all(|mut base| {
            let mut power = (p - 1) >> s;
            let mut x = 1;
            while power != 0 {
                if power & 1 == 1 {
                    x = (x * base) % modulus;
                }
                base = (base * base) % modulus;
                power >>= 1;
            }
            if x == 1 || x == modulus - 1 {
                return true;
            }
            for _ in 1..s {
                x = (x * x) % modulus;
                if x == modulus - 1 {
                    return true;
                }
            }
            false
        })
}

/// The host deduplicates labels before chunking. Validate the entire chunk
/// before compacting its entries in place, preserving caller order.
pub fn project(generator: f64, labels: &mut [f64], open: bool) -> Option<usize> {
    fn integer(x: f64) -> bool {
        x.abs() <= 9_007_199_254_740_991.0 && x.fract() == 0.0
    }
    if !integer(generator)
        || labels
            .iter()
            .any(|&p| !integer(p) || p < 0.0 || (p != 0.0 && !is_prime(p as u64)))
    {
        return None;
    }
    let n = generator.abs() as u64;
    let mut used = 0;
    for i in 0..labels.len() {
        let p = labels[i] as u64;
        // n belongs to (0) exactly for n = 0.
        let vanishes = if p == 0 { n == 0 } else { n % p == 0 };
        if vanishes != open {
            labels[used] = labels[i];
            used += 1;
        }
    }
    Some(used)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn affine_window_and_complement() {
        for (n, open, want) in [
            (0., false, vec![2., 0., 3., 5., 7.]),
            (0., true, vec![]),
            (-12., false, vec![2., 3.]),
            (12., true, vec![0., 5., 7.]),
            (1., false, vec![]),
            (1., true, vec![2., 0., 3., 5., 7.]),
        ] {
            let mut labels = [2., 0., 3., 5., 7.];
            let len = project(n, &mut labels, open).unwrap();
            assert_eq!(&labels[..len], &want);
        }
        assert_eq!(project(0., &mut [], true), Some(0));
    }

    #[test]
    fn invalid_window_is_rejected_before_compaction() {
        for bad in [1.5, f64::NAN, f64::INFINITY, 9_007_199_254_740_992.] {
            assert!(project(bad, &mut [2.], false).is_none());
            assert!(project(1., &mut [bad], false).is_none());
        }
        for bad in [-2., 1., 4., 1024., 2047., 341_550_071_728_321.] {
            let mut labels = [3., 2., bad];
            assert!(project(2., &mut labels, false).is_none());
            assert_eq!(labels, [3., 2., bad]);
        }
    }

    #[test]
    fn label_validation_agrees_with_trial_division_across_table_boundary() {
        for n in 2..10_000 {
            let prime = (2..).take_while(|d| d * d <= n).all(|d| n % d != 0);
            assert_eq!(is_prime(n), prime, "{n}");
        }
        assert!(is_prime(9_007_199_254_740_881));
    }
}
