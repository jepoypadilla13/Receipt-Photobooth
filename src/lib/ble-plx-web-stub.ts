export class Device {
  id = '';
  name: string | null = null;
  serviceUUIDs: string[] | null = null;
  async connect(): Promise<Device> { return this; }
  async discoverAllServicesAndCharacteristics(): Promise<Device> { return this; }
  async cancelConnection(): Promise<Device> { return this; }
  async services(): Promise<Service[]> { return []; }
  async characteristicsForService(_uuid: string): Promise<Characteristic[]> { return []; }
  async writeCharacteristicWithoutResponseForService(
    _service: string,
    _char: string,
    _base64: string
  ): Promise<Characteristic> {
    throw new Error('Bluetooth is unavailable in the web preview.');
  }
  async writeCharacteristicWithResponseForService(
    _service: string,
    _char: string,
    _base64: string
  ): Promise<Characteristic> {
    throw new Error('Bluetooth is unavailable in the web preview.');
  }
}

export class Service {
  uuid = '';
}

export class Characteristic {
  uuid = '';
  serviceUUID = '';
  isWritableWithoutResponse = false;
  isWritableWithResponse = false;
}

type ScanCallback = (error: Error | null, device: Device | null) => void;

export class BleManager {
  startDeviceScan(_uuids: string[] | null, _opts: unknown, callback: ScanCallback): void {
    setTimeout(() => {
      callback(new Error('Bluetooth is unavailable in the web preview.'), null);
    }, 0);
  }
  stopDeviceScan(): void {}
  destroy(): void {}
}
