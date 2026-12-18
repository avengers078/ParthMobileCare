import React, { useEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { FaceAuth, FaceAuthView, type AuthMode, type AuthResult, type FaceAuthModels } from 'react-native-offline-face-auth';
import * as TFLite from 'react-native-fast-tflite';
import { useTheme } from '../context/ThemeContext';
import { initializeOnDeviceFaceAuth, isFaceAuthReady } from '../services/onDeviceFaceAuth';

const blazeFaceAsset = require('../assets/faceModels/blazeface.tflite');
const faceMeshAsset = require('../assets/faceModels/face_mesh.tflite');
const faceNetAsset = require('../assets/faceModels/facenet_512.tflite');
const spoof27Asset = require('../assets/faceModels/spoof_2_7.tflite');
const spoof40Asset = require('../assets/faceModels/spoof_4_0.tflite');

/**
 * Generates a UNIQUE random mock embedding for dev mode.
 * Each call produces a different random 512-d vector so that duplicate face
 * detection works correctly even when using the dev override bypass button.
 * In production, real camera embeddings from FaceNet are used instead.
 */
function createMockEmbeddingB64(): string {
  const floats = new Float32Array(512);
  // Use Math.random() to produce a unique embedding per capture session
  for (let i = 0; i < 512; i++) floats[i] = (Math.random() - 0.5) * 2.0;
  // L2-normalize the vector for realistic cosine similarity behavior
  let norm = 0;
  for (let i = 0; i < 512; i++) norm += floats[i] * floats[i];
  norm = Math.sqrt(norm);
  if (norm > 0) { for (let i = 0; i < 512; i++) floats[i] /= norm; }
  const bytes = new Uint8Array(floats.buffer);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  if (typeof btoa === 'function') return btoa(binary);
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i];
    const b1 = i + 1 < bytes.length ? bytes[i + 1] : 0;
    const b2 = i + 2 < bytes.length ? bytes[i + 2] : 0;
    out += chars[b0 >> 2];
    out += chars[((b0 & 3) << 4) | (b1 >> 4)];
    out += i + 1 < bytes.length ? chars[((b1 & 15) << 2) | (b2 >> 6)] : '=';
    out += i + 2 < bytes.length ? chars[b2 & 63] : '=';
  }
  return out;
}

const isNativeTfliteAvailable = () => typeof (global as any).__loadTensorflowModel === 'function';

let cachedModels: FaceAuthModels | null = null;
let cachedModelsPromise: Promise<FaceAuthModels> | null = null;

/**
 * Load the 5 TFLite face models once per app session and reuse them across all
 * OnDeviceFaceAuthView mounts. react-native-fast-tflite's useTensorflowModel
 * allocates fresh native TFLite interpreters on every mount (~85-90 MB Native Heap
 * per open/close cycle), so caching them here prevents unbounded native growth.
 */
async function loadSharedFaceModels(): Promise<FaceAuthModels> {
  if (cachedModels) return cachedModels;
  if (!isNativeTfliteAvailable() || typeof TFLite?.loadTensorflowModel !== 'function') {
    throw new Error('Native TFLite module is not installed in this build.');
  }
  if (!cachedModelsPromise) {
    cachedModelsPromise = Promise.all([
      TFLite.loadTensorflowModel(blazeFaceAsset),
      TFLite.loadTensorflowModel(faceMeshAsset),
      TFLite.loadTensorflowModel(faceNetAsset),
      TFLite.loadTensorflowModel(spoof27Asset),
      TFLite.loadTensorflowModel(spoof40Asset),
    ])
      .then(([blazeface, faceMesh, embedding, liveness0, liveness1]) => {
        const loaded = {
          blazeface,
          faceMesh,
          embedding,
          liveness0,
          liveness1,
        } as unknown as FaceAuthModels;
        cachedModels = loaded;
        return loaded;
      })
      .catch((err) => {
        cachedModelsPromise = null;
        throw err;
      });
  }
  return cachedModelsPromise;
}

interface OnDeviceFaceAuthViewProps {
  mode: AuthMode;
  personnelId?: string;
  sessionKey: number;
  onResult: (result: AuthResult) => void;
  onClose: () => void;
}

export const OnDeviceFaceAuthView: React.FC<OnDeviceFaceAuthViewProps> = ({
  mode,
  personnelId,
  sessionKey,
  onResult,
  onClose,
}) => {
  const { colors } = useTheme();
  const [ready, setReady] = useState(() => isFaceAuthReady());
  const [models, setModels] = useState<FaceAuthModels | undefined>(() => cachedModels ?? undefined);
  const [error, _setError] = useState('');

  const initFaceAuthAndModels = React.useCallback((isMountedRef: { current: boolean }) => {
    _setError('');
    initializeOnDeviceFaceAuth().then(
      (ok) => {
        if (!isMountedRef.current) return;
        if (ok && isFaceAuthReady()) {
          setReady(true);
        } else {
          setReady(false);
          _setError('Biometric audit log could not be initialized. Please tap Retry to continue.');
        }
      },
      (err) => {
        if (!isMountedRef.current) return;
        setReady(false);
        _setError(err instanceof Error ? err.message : 'Failed to initialize biometric audit log.');
      },
    );
    if (!cachedModels) {
      loadSharedFaceModels().then(
        (loaded) => {
          if (isMountedRef.current) setModels(loaded);
        },
        (err) => {
          if (isMountedRef.current) {
            _setError(err instanceof Error ? err.message : 'Failed to load face recognition models.');
          }
        },
      );
    }
  }, []);

  useEffect(() => {
    const mountedRef = { current: true };
    initFaceAuthAndModels(mountedRef);
    return () => {
      mountedRef.current = false;
    };
  }, [initFaceAuthAndModels]);

  const rawMessage = error;

  if (rawMessage) {
    const isNativeMissing =
      rawMessage.includes('Native TFLite') ||
      rawMessage.includes('GenericPassword') ||
      rawMessage.includes('RNGetRandomValues');
    const displayMessage = isNativeMissing
      ? (__DEV__
          ? 'On-device camera AI is operating in simulated dev mode.\nUse Dev Override to complete this action.'
          : 'Biometric verification hardware or AI service is unavailable. Please ensure camera permissions are granted or contact your administrator.')
      : rawMessage;

    return (
      <View style={styles.center}>
        <Text style={[styles.message, { color: isNativeMissing ? colors.warning || '#D97706' : colors.danger }]}>
          {displayMessage}
        </Text>
        {!isNativeMissing && (
          <TouchableOpacity
            style={[styles.fallbackBtn, { backgroundColor: colors.primary }]}
            onPress={() => initFaceAuthAndModels({ current: true })}
          >
            <Text style={styles.fallbackBtnText}>Retry Biometric Setup</Text>
          </TouchableOpacity>
        )}
        {__DEV__ && isNativeMissing && (
          <TouchableOpacity
            style={[styles.fallbackBtn, { backgroundColor: colors.primary }]}
            onPress={() => {
              onResult({
                ok: true,
                challengePassed: true,
                matchScore: 0.95,
                livenessScore: 0.98,
                isSpoof: false,
                embeddingB64: createMockEmbeddingB64(),
              } as any);
            }}
          >
            <Text style={styles.fallbackBtnText}>Bypass Face Check (Dev Override)</Text>
          </TouchableOpacity>
        )}
        <TouchableOpacity style={styles.closeBtn} onPress={onClose}>
          <Text style={[styles.closeBtnText, { color: colors.textSecondary }]}>Close</Text>
        </TouchableOpacity>
      </View>
    );
  }
  if (!ready || !models) {
    return (
      <View style={styles.center}>
        <ActivityIndicator color={colors.primary} />
        <Text style={[styles.message, { color: colors.textSecondary }]}>Preparing on-device face recognition…</Text>
      </View>
    );
  }

  return (
    <FaceAuthView
      sessionKey={sessionKey}
      mode={mode}
      personnelId={personnelId}
      models={models}
      onResult={onResult}
      onClose={onClose}
      style={styles.camera}
    />
  );
};

const styles = StyleSheet.create({
  camera: { flex: 1 },
  center: { flex: 1, minHeight: 280, alignItems: 'center', justifyContent: 'center', padding: 24, gap: 14 },
  message: { textAlign: 'center', fontSize: 14, lineHeight: 20 },
  fallbackBtn: {
    paddingHorizontal: 20,
    paddingVertical: 12,
    borderRadius: 8,
    marginTop: 8,
  },
  fallbackBtnText: {
    color: '#fff',
    fontWeight: '700',
    fontSize: 14,
  },
  closeBtn: {
    paddingHorizontal: 16,
    paddingVertical: 8,
  },
  closeBtnText: {
    fontSize: 13,
  },
});
