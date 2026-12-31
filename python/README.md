# Crux for Python

An experiment, version 0.1.0. This package is the part of [Crux](https://github.com/vaubaan/crux) that your application depends on: the kernel every action goes through (guard, run, vet, mask) and the production runtime. The same kernel is what the Crux verifier simulates, so what is checked is what runs.

The verifier itself is one command for every language, installed with npm:

```bash
npm install --save-dev @vaubaan/crux
npx crux init shop --stack python
npx crux check
```

Documentation, the trust model and its limits: <https://github.com/vaubaan/crux>.
