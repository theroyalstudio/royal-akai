cmake_minimum_required(VERSION 3.22)
project(RoyalAkai VERSION 0.1.0 LANGUAGES C CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
if(APPLE)
  set(CMAKE_OSX_DEPLOYMENT_TARGET "11.0" CACHE STRING "")
endif()

# JUCE: a local checkout if JUCE_SOURCE is given, otherwise fetched from GitHub.
if(DEFINED JUCE_SOURCE)
  add_subdirectory(${JUCE_SOURCE} juce)
else()
  include(FetchContent)
  FetchContent_Declare(JUCE
    GIT_REPOSITORY https://github.com/juce-framework/JUCE.git
    GIT_TAG 8.0.12
    GIT_SHALLOW ON)
  FetchContent_MakeAvailable(JUCE)
endif()

juce_add_plugin(RoyalAkai
  COMPANY_NAME "The Royal Studio"
  BUNDLE_ID com.theroyalstudio.royalakai
  PLUGIN_MANUFACTURER_CODE Ryst
  PLUGIN_CODE RyAk
  FORMATS VST3 AU Standalone
  PRODUCT_NAME "Royal Akai"
  IS_SYNTH TRUE
  NEEDS_MIDI_INPUT TRUE
  NEEDS_MIDI_OUTPUT FALSE
  IS_MIDI_EFFECT FALSE
  EDITOR_WANTS_KEYBOARD_FOCUS FALSE
  COPY_PLUGIN_AFTER_BUILD FALSE
  VST3_CATEGORIES Instrument Sampler Drum
  AU_MAIN_TYPE kAudioUnitType_MusicDevice)

file(GLOB KIT_FILES CONFIGURE_DEPENDS ${CMAKE_CURRENT_SOURCE_DIR}/Resources/kits/*)
juce_add_binary_data(RoyalAkaiData SOURCES ${KIT_FILES})

target_sources(RoyalAkai PRIVATE
  Source/PluginProcessor.cpp
  Source/PluginEditor.cpp
  Source/Fx.cpp
  Source/Kits.cpp
  Source/Sample.cpp
  Source/Tempo.cpp
  Source/MediaLoader.cpp)

if(APPLE)
  target_sources(RoyalAkai PRIVATE Source/MediaLoaderMac.mm)
  target_link_libraries(RoyalAkai PRIVATE "-framework AVFoundation" "-framework CoreMedia" "-framework CoreGraphics")
endif()

target_compile_definitions(RoyalAkai PUBLIC
  JUCE_WEB_BROWSER=0
  JUCE_USE_CURL=0
  JUCE_VST3_CAN_REPLACE_VST2=0
  JUCE_USE_MP3AUDIOFORMAT=1
  JUCE_USE_FLAC=1)

target_link_libraries(RoyalAkai
  PRIVATE
    RoyalAkaiData
    juce::juce_audio_utils
    juce::juce_dsp
  PUBLIC
    juce::juce_recommended_config_flags
    juce::juce_recommended_lto_flags
    juce::juce_recommended_warning_flags)

# Self-test: renders pads through the engine, drives the editor (load, trim, assign),
# round-trips the saved state and writes screenshots. cmake -DRA_TESTS=ON
option(RA_TESTS "Build the self-test app" OFF)
if(RA_TESTS)
  juce_add_console_app(RoyalAkaiTest PRODUCT_NAME "RoyalAkaiTest")
  target_sources(RoyalAkaiTest PRIVATE
    tests/TestMain.cpp
    Source/PluginProcessor.cpp Source/PluginEditor.cpp Source/Fx.cpp
    Source/Kits.cpp Source/Sample.cpp Source/Tempo.cpp Source/MediaLoader.cpp)
  if(APPLE)
    target_sources(RoyalAkaiTest PRIVATE Source/MediaLoaderMac.mm)
    target_link_libraries(RoyalAkaiTest PRIVATE "-framework AVFoundation" "-framework CoreMedia" "-framework CoreGraphics")
  endif()
  target_compile_definitions(RoyalAkaiTest PRIVATE JUCE_WEB_BROWSER=0 JUCE_USE_CURL=0 JUCE_MODAL_LOOPS_PERMITTED=1
    JUCE_USE_MP3AUDIOFORMAT=1 JUCE_USE_FLAC=1 JucePlugin_Name="Royal Akai")
  target_link_libraries(RoyalAkaiTest PRIVATE RoyalAkaiData juce::juce_audio_utils juce::juce_dsp
    juce::juce_recommended_config_flags)
endif()
