---
description: Expo(React Native)アプリをAndroid Studioで完全ローカルビルドしてAPKを作成する手順
---

# Androidローカルビルド（APK作成）手順

このワークフローは、EAS（Expo Application Services）などのクラウドビルドを使わずに、**手元のパソコンのみでAPKを生成する方法**を解説しています。

## 前提条件

- [Android Studio](https://developer.android.com/studio) がインストールされていること
- 必要なAndroid SDK（APIレベル）と、Java（JDK）が含まれていること
  - ※最新のAndroid Studioをインストールすれば通常は自動設定されます。

## ステップ1: Androidプロジェクトの生成

Expoプロジェクトは初期状態ではネイティブコードを持っていません。
APIなどの変更を加えた際や初回のビルド前にはネイティブフォルダの生成（Prebuild）を行います。

```bash
# プロジェクトの expo フォルダ内で実行
cd C:\Users\shona\Documents\Coding\PDF-Actual-Viewer\expo
npm install --legacy-peer-deps
npx expo prebuild -p android --clean
```

これにより `expo/android` というフォルダが生成されます。

## ステップ2: Android Studioで開く

1. Android Studioを起動します。
2. 最初の画面で **[Open]** をクリックするか、メニューの **[File] > [Open]** をクリックします。
3. `C:\Users\shona\Documents\Coding\PDF-Actual-Viewer\expo\android` フォルダを選択して開きます（アイコンが緑のAndroidドロイドになっています）。
4. プロジェクトが開くと、画面下部のプログレスバーが動き**Gradle Sync**（依存関係の同期）が自動で始まります。
5. **重要：** 同期が完了するまで（右下に「Sync Completed」等の表示が出るまで）数分〜十数分ほど待ちます。

## ステップ2.5: JSバンドルの生成（Releaseビルド用）

Android StudioでAPK（Release/Debug問わず実機単独で動くもの）を作る前に、React NativeのJavaScriptコードをアプリ内にバンドル（パッケージ化）する必要があります。以下のコマンドを実行します。

```bash
# プロジェクトの expo フォルダ内で実行
npx expo export:embed --platform android --dev false --entry-file node_modules/expo-router/entry.js --bundle-output android/app/src/main/assets/index.android.bundle --assets-dest android/app/src/main/res/
```
※このコマンドにより `android/app/src/main/assets/` に `index.android.bundle` ファイルが生成されます。これが無いとアプリ起動時に白画面や「Unable to load script」エラーになります。

## ステップ3: APKのビルドと出力

同期が完全に終わったら、APKをビルドします。

1. 上部のメニューバーから **[Build]** をクリックします。
2. **[Build Bundle(s) / APK(s)]** にマウスを合わせます。
3. **[Build APK(s)]** をクリックします。
4. ビルドが始まり、画面下部の進捗バーが動きます（初回は時間がかかります）。
5. 成功すると画面右下に通知バルーンが表示されます。
6. 通知の **[locate]**（またはフォルダを開くリンク）をクリックすると、生成された `app-debug.apk` が保存されているフォルダが開きます。

> 保存場所の目安：`expo/android/app/build/outputs/apk/debug/app-debug.apk`

## エラーが起きた場合の対処法

### 「SDK location not found」というエラー
Android SDKの場所が認識されていません。Android Studioで上部メニュー `File > Project Structure... > SDK Location` からSDKパスが正しくセットされているか確認してください。

### 「Node.js (npm) modules not found」という関連エラー
ターミナル（コマンドプロンプトやPowerShell）で `expo` フォルダに移動し、`npm install --legacy-peer-deps` を実行して依存関係を最初から再構築してから、Android Studioの `File > Sync Project with Gradle Files` をクリックしてください。
