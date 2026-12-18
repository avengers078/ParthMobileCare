import React from 'react';
import ReactTestRenderer, { act } from 'react-test-renderer';
import { Alert } from 'react-native';
import { MultiDeviceInspectionCapture } from '../src/components/MultiDeviceInspectionCapture';
import { launchCamera, launchImageLibrary } from 'react-native-image-picker';
import { CloudinaryService } from '../src/services/cloudinaryService';

jest.mock('react-native-image-picker', () => ({
  launchCamera: jest.fn(),
  launchImageLibrary: jest.fn(),
}));

jest.mock('../src/context/ThemeContext', () => ({
  useTheme: () => ({
    isDark: false,
    colors: {
      primary: '#194D9C',
      text: '#0F172A',
      textSecondary: '#475569',
      border: '#CBD5E1',
      surface: '#FFFFFF',
    },
  }),
}));

jest.mock('../src/services/cloudinaryService', () => ({
  CloudinaryService: {
    isConfigured: jest.fn(() => true),
    uploadImage: jest.fn(),
    getDeviceThumbnailUrl: jest.fn((url: string) => url),
  },
}));

describe('Lead Device Photo Capture (3 Independent Slots)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  const findTextNodes = (root: ReactTestRenderer.ReactTestInstance, text: string) =>
    root.findAll(node => (node.type as any) === 'Text' && node.props.children === text);

  const pressNode = async (node: ReactTestRenderer.ReactTestInstance) => {
    let curr: ReactTestRenderer.ReactTestInstance | null = node;
    while (curr && typeof curr.props?.onPress !== 'function') {
      curr = curr.parent;
    }
    if (!curr) throw new Error('No parent with onPress found');
    await curr.props.onPress();
  };

  it('renders 3 independent slots with Camera and Gallery buttons when empty (0/3)', async () => {
    const onChange = jest.fn();
    let tree!: ReactTestRenderer.ReactTestRenderer;
    await act(async () => {
      tree = ReactTestRenderer.create(
        <MultiDeviceInspectionCapture
          photos={[]}
          onChange={onChange}
          brand="Apple"
          maxPhotos={3}
          title="Device Issue / Repair Photos"
          subtitle="Capture up to 3 photos: Damage, Screen, or Issue"
          slotLabels={['Device Issue Photo 1', 'Device Issue Photo 2', 'Device Issue Photo 3']}
          folder="leads"
          tags={['repair_inquiry', 'Apple']}
          independentSlots={true}
        />
      );
    });

    const root = tree.root;
    expect(findTextNodes(root, 'Device Issue / Repair Photos').length).toBe(1);
    expect(findTextNodes(root, 'Camera').length).toBe(3);
    expect(findTextNodes(root, 'Gallery').length).toBe(3);
  });

  it('keeps Slot 3 Camera and Gallery visible after Slot 1 and Slot 2 are filled (2/3)', async () => {
    const onChange = jest.fn();
    let tree!: ReactTestRenderer.ReactTestRenderer;
    await act(async () => {
      tree = ReactTestRenderer.create(
        <MultiDeviceInspectionCapture
          photos={['https://cdn.example.com/p1.jpg', 'https://cdn.example.com/p2.jpg']}
          onChange={onChange}
          brand="Samsung"
          maxPhotos={3}
          title="Device Issue / Repair Photos"
          slotLabels={['Device Issue Photo 1', 'Device Issue Photo 2', 'Device Issue Photo 3']}
          independentSlots={true}
        />
      );
    });

    const root = tree.root;
    expect(findTextNodes(root, 'Replace').length).toBe(2);
    expect(findTextNodes(root, 'Remove').length).toBe(2);
    expect(findTextNodes(root, 'Camera').length).toBe(1);
    expect(findTextNodes(root, 'Gallery').length).toBe(1);
  });

  it('uploads photo to Slot 3 via Camera without affecting Slot 1 and Slot 2', async () => {
    (launchCamera as jest.Mock).mockResolvedValueOnce({
      assets: [{ uri: 'file:///tmp/photo3.jpg', fileSize: 1024 }],
    });
    (CloudinaryService.uploadImage as jest.Mock).mockResolvedValueOnce({
      success: true,
      secureUrl: 'https://cdn.example.com/p3.jpg',
    });

    const onChange = jest.fn();
    let tree!: ReactTestRenderer.ReactTestRenderer;
    await act(async () => {
      tree = ReactTestRenderer.create(
        <MultiDeviceInspectionCapture
          photos={['https://cdn.example.com/p1.jpg', 'https://cdn.example.com/p2.jpg']}
          onChange={onChange}
          brand="Vivo"
          maxPhotos={3}
          folder="leads"
          tags={['repair_inquiry', 'Vivo']}
          independentSlots={true}
        />
      );
    });

    const cameraText = findTextNodes(tree.root, 'Camera')[0];
    await act(async () => {
      await pressNode(cameraText);
    });

    expect(CloudinaryService.uploadImage).toHaveBeenCalledWith('file:///tmp/photo3.jpg', {
      folder: 'leads',
      tags: ['repair_inquiry', 'Vivo', 'slot_3'],
    });
    expect(onChange).toHaveBeenCalledWith([
      'https://cdn.example.com/p1.jpg',
      'https://cdn.example.com/p2.jpg',
      'https://cdn.example.com/p3.jpg',
    ]);
  });

  it('removes Slot 1 without shifting or reordering Slot 2 and Slot 3', async () => {
    const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation((_title, _msg, buttons) => {
      const removeBtn = buttons?.find(b => b.text === 'Remove');
      removeBtn?.onPress?.();
    });

    const onChange = jest.fn();
    let tree!: ReactTestRenderer.ReactTestRenderer;
    await act(async () => {
      tree = ReactTestRenderer.create(
        <MultiDeviceInspectionCapture
          photos={[
            'https://cdn.example.com/p1.jpg',
            'https://cdn.example.com/p2.jpg',
            'https://cdn.example.com/p3.jpg',
          ]}
          onChange={onChange}
          maxPhotos={3}
          independentSlots={true}
        />
      );
    });

    const removeButtons = findTextNodes(tree.root, 'Remove');
    await act(async () => {
      await pressNode(removeButtons[0]);
    });

    expect(onChange).toHaveBeenCalledWith([
      '',
      'https://cdn.example.com/p2.jpg',
      'https://cdn.example.com/p3.jpg',
    ]);

    alertSpy.mockRestore();
  });

  it('does not modify photos when camera or gallery is canceled', async () => {
    (launchImageLibrary as jest.Mock).mockResolvedValueOnce({ didCancel: true });
    const onChange = jest.fn();
    let tree!: ReactTestRenderer.ReactTestRenderer;
    await act(async () => {
      tree = ReactTestRenderer.create(
        <MultiDeviceInspectionCapture
          photos={['https://cdn.example.com/p1.jpg', 'https://cdn.example.com/p2.jpg']}
          onChange={onChange}
          maxPhotos={3}
          independentSlots={true}
        />
      );
    });

    const galleryText = findTextNodes(tree.root, 'Gallery')[0];
    await act(async () => {
      await pressNode(galleryText);
    });

    expect(launchImageLibrary).toHaveBeenCalled();
    expect(onChange).not.toHaveBeenCalled();
  });
});
