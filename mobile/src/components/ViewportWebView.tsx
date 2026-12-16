import React, { type RefObject } from 'react';
import { StyleSheet, View } from 'react-native';
import {
  WebView,
  type WebViewMessageEvent,
  type WebViewProps,
} from 'react-native-webview';
import { COLORS } from '../ui/formatters';

type OnErrorHandler = NonNullable<WebViewProps['onError']>;
type OnHttpErrorHandler = NonNullable<WebViewProps['onHttpError']>;

export interface ViewportWebViewProps {
  readonly webViewRef: RefObject<WebView<{}> | null>;
  readonly webViewKey: number;
  readonly entryUrl: string;
  readonly visible: boolean;
  readonly onMessage: (event: WebViewMessageEvent) => void;
  readonly onProcessTerminated: () => void;
  readonly onLoadError: (message: string) => void;
}

const ALLOWED_ORIGINS: string[] =
  typeof __DEV__ !== 'undefined' && __DEV__
    ? ['http://127.0.0.1:*', 'http://localhost:*', 'http://*']
    : ['http://127.0.0.1:*', 'http://localhost:*'];

export function ViewportWebView({
  webViewRef,
  webViewKey,
  entryUrl,
  visible,
  onMessage,
  onProcessTerminated,
  onLoadError,
}: ViewportWebViewProps): React.JSX.Element {
  const handleError: OnErrorHandler = (event) => {
    const desc = event.nativeEvent.description || '無法載入 3D 軌道視窗';
    onLoadError(desc);
  };

  const handleHttpError: OnHttpErrorHandler = (event) => {
    onLoadError(`3D 視窗資源回應 HTTP ${event.nativeEvent.statusCode}`);
  };

  return (
    <View
      style={[StyleSheet.absoluteFill, styles.container, !visible && styles.hidden]}
      pointerEvents={visible ? 'auto' : 'none'}
    >
      <WebView<{}>
        key={webViewKey}
        ref={webViewRef}
        source={{ uri: entryUrl }}
        style={styles.webView}
        originWhitelist={ALLOWED_ORIGINS}
        javaScriptEnabled
        domStorageEnabled
        scrollEnabled={false}
        bounces={false}
        overScrollMode="never"
        showsHorizontalScrollIndicator={false}
        showsVerticalScrollIndicator={false}
        allowsInlineMediaPlayback
        mediaPlaybackRequiresUserAction={false}
        setBuiltInZoomControls={false}
        setDisplayZoomControls={false}
        onMessage={onMessage}
        onContentProcessDidTerminate={onProcessTerminated}
        onRenderProcessGone={onProcessTerminated}
        onError={handleError}
        onHttpError={handleHttpError}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    backgroundColor: COLORS.bgSpace,
  },
  hidden: {
    opacity: 0,
  },
  webView: {
    flex: 1,
    backgroundColor: COLORS.bgSpace,
  },
});
