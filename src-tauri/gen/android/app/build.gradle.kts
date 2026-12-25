import java.util.Properties
import org.jetbrains.kotlin.gradle.dsl.JvmTarget

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("rust")
}

val tauriProperties = Properties().apply {
    val propFile = file("tauri.properties")
    if (propFile.exists()) {
        propFile.inputStream().use { load(it) }
    }
}

// 4.4.25 P1-8：网关令牌不进仓库——构建时读仓库根 .env.local 的 VITE_ZLK_GATEWAY_KEY（同名环境变量优先），读不到就是空串
fun zlkGatewayKey(): String {
    val fromEnv = System.getenv("VITE_ZLK_GATEWAY_KEY")?.trim().orEmpty()
    if (fromEnv.isNotEmpty()) return fromEnv
    val envFile = file("../../../../.env.local")
    if (!envFile.exists()) return ""
    val props = Properties()
    envFile.inputStream().use { props.load(it) }
    return props.getProperty("VITE_ZLK_GATEWAY_KEY", "").trim()
}

// 4.4.26 P2-05：家里电脑的局域网网关地址同样不进代码——读 .env.local 的 VITE_ZLK_GATEWAY_LAN（同名环境变量优先），缺省 http://192.168.1.101:7777
fun zlkGatewayLan(): String {
    val fromEnv = System.getenv("VITE_ZLK_GATEWAY_LAN")?.trim().orEmpty()
    if (fromEnv.isNotEmpty()) return fromEnv
    val envFile = file("../../../../.env.local")
    if (!envFile.exists()) return "http://192.168.1.101:7777"
    val props = Properties()
    envFile.inputStream().use { props.load(it) }
    return props.getProperty("VITE_ZLK_GATEWAY_LAN", "").trim().ifEmpty { "http://192.168.1.101:7777" }
}

android {
    compileSdk = 37
    namespace = "com.ziliaoku.app"
    // 前端已由 Rust custom-protocol 编进 libapp_lib.so；APK assets 里的同款前端是重复副本，
    // 1.1.39 起不再打包，避免安装包白胖约 8MB。模型等原生资源如有需要仍放默认 assets 目录。
    sourceSets {
        getByName("main") {
            assets.setSrcDirs(emptyList<String>())
        }
    }
    defaultConfig {
        manifestPlaceholders["usesCleartextTraffic"] = "false"
        applicationId = "com.ziliaoku.app"
        minSdk = 24
        targetSdk = 37
        // versionCode 遵循用户版本规范：主×1000 + 次×100 + 修订；4.4.26 → 4426，可覆盖 4.4.24 的 4424。
        versionCode = run {
            val parts = tauriProperties.getProperty("tauri.android.versionName", "4.4.26").split('.')
            (parts.getOrNull(0)?.toIntOrNull() ?: 0) * 1000 +
                (parts.getOrNull(1)?.toIntOrNull() ?: 0) * 100 +
                (parts.getOrNull(2)?.toIntOrNull() ?: 0)
        }
        versionName = tauriProperties.getProperty("tauri.android.versionName", "4.4.26")
        // 4.4.25：网关令牌（旧内置 Key 已吊销）；不进 git，只在构建产物 BuildConfig 里
        buildConfigField("String", "ZLK_GATEWAY_KEY", "\"${zlkGatewayKey().replace("\\", "\\\\").replace("\"", "\\\"")}\"")
        // 4.4.26 P2-⑤：局域网网关地址（可换 IP，不用改代码）
        buildConfigField("String", "ZLK_GATEWAY_LAN", "\"${zlkGatewayLan().trim().trimEnd('/').removeSuffix("/v1").replace("\\", "\\\\").replace("\"", "\\\"")}\"")
        // 只出 arm64：多带三份 sherpa/onnxruntime 的 .so 会白白多出十几 MB
        ndk { abiFilters += listOf("arm64-v8a") }
    }
    buildTypes {
        getByName("debug") {
            applicationIdSuffix = ".debug"
            manifestPlaceholders["usesCleartextTraffic"] = "true"
            isDebuggable = true
            isJniDebuggable = true
            isMinifyEnabled = false
            packaging {
                jniLibs.keepDebugSymbols.add("*/arm64-v8a/*.so")
                jniLibs.keepDebugSymbols.add("*/armeabi-v7a/*.so")
                jniLibs.keepDebugSymbols.add("*/x86/*.so")
                jniLibs.keepDebugSymbols.add("*/x86_64/*.so")
            }
        }
        getByName("release") {
            optimization {
               enable = true
            }
            proguardFiles(
                *fileTree(".") {
                  include("**/*.pro")
                  exclude("build/**")
                }.files.toTypedArray()
            )
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_1_8
        targetCompatibility = JavaVersion.VERSION_1_8
    }
    buildFeatures {
        buildConfig = true
    }
    // 模型走 AssetManager 直接读原始字节（sherpa 用 AASSET_MODE_BUFFER + getBuffer），压缩过的 asset 拿不到缓冲区。
    // 0.8.13 及之前只禁了 onnx，tokens.txt 在包里是 DEFLATE 的，一并禁掉。
    androidResources {
        noCompress += listOf("onnx", "txt")
    }
    // APK 内的 .so 采用 DEFLATE 压缩，安装时由系统解压到 nativeLibraryDir。
    // 功能与对齐不变（ELF 内的 16KB 段对齐仍保留），只让下载/传输的 APK 显著变小。
    packaging {
        jniLibs {
            useLegacyPackaging = true
        }
    }
}

kotlin {
    compilerOptions {
        jvmTarget = JvmTarget.JVM_1_8
    }
}

rust {
    rootDirRel = "../../../"
}

dependencies {
    // 悬浮字幕独立模块：App 只认 OverlayBridge 接口，UI 全在模块里，可整包抽走
    implementation(project(":zlk-overlay"))
    // 本机离线语音识别（sherpa-onnx JNI + Kotlin API），模型在 src/main/assets/asr
    // sherpa-onnx.aar 2.0.3 已自带 16KB 对齐的 libonnxruntime.so，不要再往 jniLibs 塞旧 ORT，
    // 否则旧 4KB 库会覆盖它，16KB 页手机上的语音转文字又会被打回“只存录音”。
    implementation(files("libs/sherpa-onnx.aar"))
    // 离线中文 OCR（ML Kit bundled，模型随 APK 走，不依赖 Google Play 服务，断网可用）
    implementation("com.google.mlkit:text-recognition-chinese:16.0.1")
    implementation("com.google.android.gms:play-services-tasks:18.2.0")
    implementation("androidx.webkit:webkit:1.14.0")
    implementation("androidx.appcompat:appcompat:1.7.1")
    implementation("androidx.activity:activity-ktx:1.10.1")
    implementation("com.google.android.material:material:1.12.0")
    implementation("androidx.lifecycle:lifecycle-process:2.10.0")
    testImplementation("junit:junit:4.13.2")
    androidTestImplementation("androidx.test.ext:junit:1.1.4")
    androidTestImplementation("androidx.test.espresso:espresso-core:3.5.0")
}

apply(from = file("tauri.build.gradle.kts"))
