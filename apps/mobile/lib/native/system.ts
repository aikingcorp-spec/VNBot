import { Alert, I18nManager } from "react-native";

/** The system calls of code whose tests run without React Native. */
export const showAlert = (...args: Parameters<typeof Alert.alert>) => Alert.alert(...args);
export const rtlLayout = () => I18nManager.isRTL;
