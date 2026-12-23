import random
import unittest
from math import fsum
from simulation.scientific_weight_sampling import NormalizedWeightSampler, feasible_bounds


class ScientificWeightSamplingTests(unittest.TestCase):
    def test_normalization_tightens_bounds(self):
        for (lo, hi), (a, b) in zip(feasible_bounds([.6, .4], [10, 10]), [(0.56,0.64),(.36,.44)]):
            self.assertAlmostEqual(lo, a)
            self.assertAlmostEqual(hi, b)

    def test_normalization_fixed_peer(self):
        sampler = NormalizedWeightSampler([.6,.4], [10,0])
        self.assertEqual(sampler.draw(random.Random(42)), (.6,.4))

    def test_fixed_single_relationship(self):
        self.assertEqual(NormalizedWeightSampler([1], [99]).draw(random.Random(42)), (1,))

    def test_repeatable(self):
        sampler = NormalizedWeightSampler([.6,.2,.2], [15,25,30])
        a,b = random.Random(42), random.Random(42)
        self.assertEqual([sampler.draw(a) for _ in range(100)], [sampler.draw(b) for _ in range(100)])

    def test_feasible_draws_with_held_weights(self):
        sampler = NormalizedWeightSampler([.4,.3,.2,.08,.02], [99,10,0,50,5])
        rng = random.Random(42)
        for _ in range(1000):
            draw = sampler.draw(rng)
            self.assertAlmostEqual(fsum(draw),1,places=12)
            self.assertEqual(draw[2],.2)
            for w,(lo,hi) in zip(draw,sampler.bounds):
                self.assertGreaterEqual(w,lo - 1e-12)
                self.assertLessEqual(w,hi + 1e-12)

    def test_two_weight_uniform(self):
        sampler = NormalizedWeightSampler([.6,.4], [10,10])
        rng = random.Random(42)
        samples = [sampler.draw(rng)[0] for _ in range(5000)]
        self.assertAlmostEqual(fsum(samples)/len(samples),.6,delta=.001)
        self.assertLess(min(samples),.561)
        self.assertGreater(max(samples),.639)
        for bin_number in range(4):
            lo = .56 + .02*bin_number
            hi = lo + .02
            self.assertTrue(1100 <= sum(lo <= s < hi for s in samples) <= 1400)

    def test_invalid_inputs(self):
        for weights, uncertainties in [([],[]),([.6,.3],[10,10]),([.6,.4],[10]),([.6,.4],[100,0]),([.6,.4],[10.5,0]),([1,0],[0,0])]:
            with self.subTest(weights=weights,uncertainties=uncertainties):
                with self.assertRaises(ValueError):
                    NormalizedWeightSampler(weights,uncertainties)


if __name__ == "__main__":
    unittest.main()
