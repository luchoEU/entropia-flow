/** Additions of the Tauri host to the window interface. Contract: spec/client-native-host.md */
declare const NL_HOSTPID: number;
declare namespace Neutralino.window {
    function isAlive(id: number): Promise<boolean>;
    function nativeHandle(id?: number): Promise<number>;
}
