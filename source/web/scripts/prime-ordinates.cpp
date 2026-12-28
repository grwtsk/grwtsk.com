// Build-only numerical approximation of the positive critical-line phases.
// Compile with g++ -O3 -std=c++17 -ffp-contract=off prime-ordinates.cpp -o prime-ordinates
// The only input is a count. Standard output is a stream of unsigned
// little-endian 24-bit differences of rounded ordinates in units 2^-19.
// These are numerical approximations. The finite grid and truncated
// asymptotic expansion do not certify isolation or completeness.
#include <algorithm>
#include <array>
#include <charconv>
#include <cmath>
#include <complex>
#include <cstdio>
#include <stdexcept>
#include <string_view>

namespace {
using Real = long double;
using C = std::complex<Real>;
constexpr Real pi = 3.141592653589793238462643383279502884L;
constexpr int stride = 16, block = 4096, radius = 10;
constexpr int capacity = 1024;
constexpr int startup = 1024;
constexpr int ticks = 1 << 19;
constexpr int maxCount = 6000000;
static_assert(startup*stride % block == 0 && startup/2+32 <= capacity);
static_assert(2*radius < block && ticks % stride == 0);

// At 1/2+it a local term has amplitude p^(-1/2), angle -t log(p).
// Construct the terms at products by multiplicativity, including powers.
struct Terms {
  std::array<Real,capacity+1> log{}, amplitude{};
  std::array<double,capacity+1> cosine{}, sine{};

  Terms() {
    std::array<int,capacity+1> factor{};
    amplitude[1] = 1;
    for (int n = 2; n <= capacity; ++n) {
      if (!factor[n]) {
        log[n] = std::log(Real(n));
        amplitude[n] = 1 / std::sqrt(Real(n));
        for (int m = n*n; m <= capacity; m += n)
          if (!factor[m]) factor[m] = n;
      } else {
        int p = factor[n];
        log[n] = log[p] + log[n / p];
        amplitude[n] = amplitude[p] * amplitude[n / p];
      }
    }
    for (int n = 1; n <= capacity; ++n) {
      cosine[n] = std::cos(log[n] / stride);
      sine[n] = std::sin(log[n] / stride);
    }
  }
};

// Euler–Maclaurin at low heights. B_(2k)/(2k)! for k = 1,...,10.
// https://dlmf.nist.gov/25.2#iii and https://dlmf.nist.gov/5.11#i
constexpr Real bern[] = {
  1.L/12, -1.L/720, 1.L/30240, -1.L/1209600, 1.L/47900160,
  -691.L/1307674368000, 1.L/74724249600, -3617.L/10670622842880000,
  43867.L/5109094217170944000, -174611.L/802857662698291200000.L
};

Real theta(Real t) {
  if (t >= 32) {
    Real u = 1 / (t*t);
    return (t/2)*(std::log(t/(2*pi))-1) - pi/8
      + (1.L/48 + u*(7.L/5760 + u*(31.L/80640 + u*127.L/430080))) / t;
  }
  // Shift log Gamma out of the origin before Stirling expansion.
  C z(.25L, t/2);
  Real arg = -t/2 * std::log(pi);
  for (int k=0; k<12; ++k, z += 1) arg -= std::arg(z);
  C stirling = (z-.5L)*std::log(z)-z, weight = 1.L / z;
  int j = 1;
  for (Real b : bern) {
    stirling += b*weight;
    weight *= Real(j*(j+1)) / (z*z);
    j += 2;
  }
  return arg + stirling.imag();
}

double initial(Real t, const Terms& terms) {
  int m = 32 + int(t/2);
  C s(.5L, t), sum(0), tail = Real(m)/(s-1.L)+.5L, weight = s/Real(m);
  for (int n=1; n<m; ++n)
    sum += std::polar(terms.amplitude[n], -t*terms.log[n]);
  int j = 1;
  for (Real b : bern) {
    tail += b*weight;
    weight *= (s+Real(j))*(s+Real(j+1)) / Real(m*m);
    j += 2;
  }
  sum += tail*std::polar(terms.amplitude[m], -t*terms.log[m]);
  return (std::polar(1.L,theta(t))*sum).real();
}

// Riemann–Siegel correction through C4. See
// https://mathworld.wolfram.com/Riemann-SiegelFormula.html (7–11).
// Change variables x=2p-1. The even coefficients below follow from
// power series division of cos(pi*(x²/2+3/8)) by cos(pi*x) at x=0.
// Expanding the entire ratio avoids 0/0 at both removable singularities.
struct Correction {
  static constexpr int degree = 23;
  double coeff[5][degree+1]{};

  Correction() {
    constexpr Real f[] = {
      0.3826834323650897717L, 0.4372404680775204494L, 0.1323765754803435233L,
      -0.01360502604767418865L, -0.01356762197010358089L, -0.001623725323144465283L,
      0.0002970535373337969078L, 0.00007943300879521469588L, 4.655612461450450504e-7L,
      -1.432725163095510575e-6L, -1.035484711231294608e-7L, 1.235792708386173806e-8L,
      1.788108385795490499e-9L, -3.391414389927035907e-11L, -1.63266339025659051e-11L,
      -3.785109318541220383e-13L, 9.327423259201724846e-14L, 5.221843015978136855e-15L,
      -3.35067307274426379e-16L, -3.412426522811726494e-17L, 5.75120334143239916e-19L,
      1.489530136321150545e-19L, 1.256537271702141685e-21L, -4.721295250143425669e-22L,
    };
    Real p = pi*pi;
    for (int i=0; i<=degree; ++i) {
      auto d = [&](int n) {
        int j = 2*i + n + (n%2);
        if (j > 2*degree) return 0.L;
        Real a = f[j/2];
        for (int k=0; k<n; ++k) a *= j-k;
        return a;
      };
      coeff[0][i] = d(0);
      coeff[1][i] = -d(3)/(12*p);
      coeff[2][i] = (d(2)/16 + d(6)/(288*p))/p;
      coeff[3][i] = -(d(1)/32 + (d(5)/120 + d(9)/(10368*p))/p)/p;
      coeff[4][i] = (d(0)/128 + (19*d(4)/1536 + (11*d(8)/23040 + d(12)/(497664*p))/p)/p)/p;
    }
  }

  double operator()(double a, int m) const {
    double x = 2*(a-m)-1, y=x*x, u=1/a;
    double value = 0;
    for (int i=4; i>=0; --i) {
      double c = coeff[i][degree];
      for (int k=degree-1; k>=0; --k) c = c*y + coeff[i][k];
      value = u*value + (i%2 ? x*c : c);
    }
    return (m%2 ? value : -value) / std::sqrt(a);
  }
};

// Sample Hardy Z on a dyadic lattice. Restart phases at each block to
// limit drift. Keep the complex sum through the final theta rotation.
void sample(double* out, int start, const Terms& terms, const Correction& correction) {
  if (start < startup*stride) {
    for (int k=0; k<block; ++k) out[k] = initial(Real(start+k)/stride, terms);
    return;
  }
  double x[capacity+1], y[capacity+1];
  int last = int(std::sqrt((start+block)/(2*pi*stride)));
  if (last > capacity) throw std::runtime_error("Exceeded numerical section");
  for (int n=1; n<=last; ++n) {
    Real phase = Real(start)/stride * terms.log[n];
    x[n] = terms.amplitude[n]*std::cos(phase);
    y[n] = terms.amplitude[n]*std::sin(phase);
  }
  for (int k=0; k<block; ++k) {
    double t = double(start+k)/stride, a = std::sqrt(t/(2*pi));
    int m = int(a);
    double re[8]{}, im[8]{};
    int n=1;
    for (; n+7<=m; n+=8) {
      for (int j=0; j<8; ++j) {
        double u=x[n+j], v=y[n+j], c=terms.cosine[n+j], s=terms.sine[n+j];
        re[j] += u;
        im[j] += v;
        x[n+j]=u*c-v*s;
        y[n+j]=v*c+u*s;
      }
    }
    for (; n<=last; ++n) {
      double u=x[n], v=y[n], c=terms.cosine[n], s=terms.sine[n];
      if (n<=m) { re[0] += u; im[0] += v; }
      x[n]=u*c-v*s;
      y[n]=v*c+u*s;
    }
    for (int j=1; j<8; ++j) { re[0]+=re[j]; im[0]+=im[j]; }
    Real angle=theta(t);
    out[k] = 2*(re[0]*std::cos(angle)+im[0]*std::sin(angle)) + correction(a,m);
  }
}

// Interpolate 2r neighboring samples by a polynomial centered between
// the two central samples. Even/odd parts are polynomials in u=x².
struct Interpolant {
  double e[radius], o[radius];
  explicit Interpolant(const double* z) {
    for (int j=0; j<radius; ++j) {
      e[j]=(z[1+j]+z[-j])*.5;
      o[j]=(z[1+j]-z[-j])/(2*j+1);
    }
    for (int d=1; d<radius; ++d)
      for (int j=radius-1; j>=d; --j) {
        double h = d*(2*j+1-d);
        e[j]=(e[j]-e[j-1])/h;
        o[j]=(o[j]-o[j-1])/h;
      }
  }

  double value(double x, double& slope) const {
    double u=x*x, a=e[radius-1], b=o[radius-1], da=0, db=0;
    for (int i=radius-2; i>=0; --i) {
      double w=u-(i+.5)*(i+.5);
      da=w*da+a;
      db=w*db+b;
      a=w*a+e[i];
      b=w*b+o[i];
    }
    slope=b+2*x*(da+x*db);
    return a+x*b;
  }

  double root(double lo, double hi, double left, double right) const {
    if (left == 0) return lo;
    if (right == 0) return hi;
    double x=lo-left/(right-left)*(hi-lo);
    for (int k=0; k<48; ++k) {
      double slope, y=value(x,slope);
      if (y == 0 || hi-lo<1e-12) return x;
      if ((y<0)==(left<0)) lo=x; else hi=x;
      double step=slope == 0 ? hi-lo : y/slope;
      if (std::abs(step)<1e-12) return x;
      x-=step;
      if (!(x>lo && x<hi)) x=(lo+hi)*.5;
    }
    throw std::runtime_error("Unresolved root bracket");
  }
};

void generate(int count) {
  Terms terms;
  Correction correction;
  std::array<double, block+2*radius> z{};
  long long prev=0;
  for (int start=0; count>0; start+=block) {
    auto center=z.data()+2*radius;
    sample(center,start,terms,correction);
    for (int i=0; i<block; ++i)
      if (!std::isfinite(center[i])) throw std::runtime_error("Nonfinite grid value");
    // Hardy Z is even. Later blocks carry the previous 2r samples so
    // the interpolation grid covers each interval exactly once.
    if (!start) for (int j=1; j<radius; ++j) center[-j]=center[j];
    for (int k=start ? -radius : 0; k<block-radius && count; ++k) {
      const double* f=center+k;
      auto emit = [&](double x) {
        if (!count) return;
        if (!(x>=-.5 && x<=.5)) throw std::runtime_error("Root outside its grid cell");
        long long tick = std::llround(((start+k+.5)+x)*(ticks/stride));
        long long gap = tick-prev;
        if (gap<=0 || gap>0xffffff) throw std::runtime_error("Unencodable gap");
        for (int i=0; i<3; ++i)
          if (std::putchar((gap>>(8*i))&255)==EOF) throw std::runtime_error("Write failed");
        prev=tick;
        --count;
      };
      if ((f[0]<0)!=(f[1]<0)) {
        Interpolant p(f);
        emit(p.root(-.5,.5,f[0],f[1]));
      } else {
        // Two nearby roots can lie between consecutive samples. Locate
        // stationary points where the interpolated derivative reverses.
        double d=f[1]-f[0];
        if (std::abs(d)>std::max(std::abs(d-f[0]+f[-1]),std::abs(f[2]-f[1]-d))) continue;
        Interpolant p(f);
        double a,b;
        p.value(-.5,a);
        p.value(.5,b);
        if ((a<0)==(b<0) || (a<0)!=(f[0]>0)) continue;
        double lo=-.5, hi=.5;
        for (int j=0; j<22; ++j) {
          double x=(lo+hi)*.5,s;
          p.value(x,s);
          if ((s<0)==(a<0)) lo=x; else hi=x;
        }
        double x=(lo+hi)*.5,s,v=p.value(x,s);
        if ((v<0)!=(f[0]<0)) {
          emit(p.root(-.5,x,f[0],v));
          emit(p.root(x,.5,v,f[1]));
        }
      }
    }
    std::copy_n(center+block-2*radius, 2*radius, z.data());
  }
}
}

int main(int argc, char** argv) try {
  int count=maxCount;
  if (argc>1) {
    std::string_view arg(argv[1]);
    const char* end=arg.data()+arg.size();
    auto parsed=std::from_chars(arg.data(),end,count);
    if (argc!=2 || parsed.ec!=std::errc{} || parsed.ptr!=end || count<1 || count>maxCount)
      throw std::invalid_argument("Expected one optional count from 1 to 6000000");
  }
  generate(count);
  if (std::fflush(stdout)) throw std::runtime_error("Flush failed");
  return 0;
} catch (const std::exception& error) {
  std::fprintf(stderr,"prime-ordinates: %s\n",error.what());
  return 1;
}
