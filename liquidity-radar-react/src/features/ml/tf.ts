// The TensorFlow.js surface this app uses, assembled from the packages it
// actually runs instead of the `@tensorflow/tfjs` umbrella.
//
// The umbrella also ships the WebGL backend (83 KB gz), the SavedModel /
// GraphModel converter and tfjs-data. None of them run here: tfBackend.ts
// pins every model to the CPU backend and the models are built with the
// layers API. Registration order is the umbrella's (core, its gradients and
// chained tensor ops, then layers and the backend), so training and
// `tensor.method()` calls behave exactly as before.
import '@tensorflow/tfjs-core'
import '@tensorflow/tfjs-core/dist/register_all_gradients'
import '@tensorflow/tfjs-core/dist/public/chained_ops/register_all_chained_ops'
import '@tensorflow/tfjs-backend-cpu'
export * from '@tensorflow/tfjs-core'
export * from '@tensorflow/tfjs-layers'
