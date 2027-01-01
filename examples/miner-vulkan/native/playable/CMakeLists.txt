cmake_minimum_required(VERSION 4.2)
project(StarlightMiner LANGUAGES CXX)
if(NOT WIN32 OR NOT MSVC OR NOT CMAKE_SIZEOF_VOID_P EQUAL 8 OR NOT CMAKE_CXX_COMPILER_ARCHITECTURE_ID STREQUAL "x64")
  message(FATAL_ERROR "Use Visual Studio MSVC targeting Windows x64 (-A x64)")
endif()
if(NOT DEFINED ENV{VULKAN_SDK})
  message(FATAL_ERROR "Set VULKAN_SDK to the installed Vulkan SDK (tested recipe: 1.4.357.0)")
endif()
find_package(Vulkan REQUIRED)
find_program(GLSLANG glslangValidator HINTS "$ENV{VULKAN_SDK}/Bin" REQUIRED NO_DEFAULT_PATH)
find_program(SPIRV_VAL spirv-val HINTS "$ENV{VULKAN_SDK}/Bin" REQUIRED NO_DEFAULT_PATH)
set(shader_outputs)
foreach(stage vert frag)
  set(src "${CMAKE_CURRENT_SOURCE_DIR}/miner.${stage}")
  set(out "${CMAKE_CURRENT_BINARY_DIR}/miner.${stage}.spv")
  add_custom_command(OUTPUT "${out}"
    COMMAND "${GLSLANG}" -V --target-env vulkan1.0 "${src}" -o "${out}.tmp"
    COMMAND "${SPIRV_VAL}" --target-env vulkan1.0 "${out}.tmp"
    COMMAND "${CMAKE_COMMAND}" -E rename "${out}.tmp" "${out}" DEPENDS "${src}" VERBATIM)
  list(APPEND shader_outputs "${out}")
endforeach()
add_custom_target(miner_shaders DEPENDS ${shader_outputs})
add_executable(StarlightMiner WIN32 main.cpp)
add_dependencies(StarlightMiner miner_shaders)
target_compile_features(StarlightMiner PRIVATE cxx_std_17)
target_compile_definitions(StarlightMiner PRIVATE UNICODE _UNICODE NOMINMAX WIN32_LEAN_AND_MEAN VK_USE_PLATFORM_WIN32_KHR)
target_compile_options(StarlightMiner PRIVATE /utf-8 /W4 /EHsc)
set_property(TARGET StarlightMiner PROPERTY MSVC_RUNTIME_LIBRARY "MultiThreaded$<$<CONFIG:Debug>:Debug>")
target_link_libraries(StarlightMiner PRIVATE Vulkan::Vulkan windowscodecs ole32 user32 gdi32 shell32)
set(asset_root "${CMAKE_CURRENT_SOURCE_DIR}/../../assets")
find_program(NODE_EXECUTABLE NAMES node REQUIRED)
set(baked_luna "${CMAKE_CURRENT_BINARY_DIR}/generated/luna.glb")
add_custom_command(OUTPUT "${baked_luna}"
  COMMAND "${CMAKE_COMMAND}" -E rm -f "${baked_luna}"
  COMMAND "${NODE_EXECUTABLE}" "${CMAKE_CURRENT_SOURCE_DIR}/convert-luna.cjs" "${baked_luna}"
  DEPENDS convert-luna.cjs luna-bake.js "${asset_root}/luna.glb" "${asset_root}/luna.glb.js" "${asset_root}/agent-glb.js"
  COMMENT "Bake the real Luna mesh and embedded JPEG with offline Edge"
  VERBATIM)
add_custom_target(miner_luna DEPENDS "${baked_luna}")
add_dependencies(StarlightMiner miner_luna)
set(assets "${baked_luna}" "${asset_root}/ruins-v3.png" "${asset_root}/luna-v3.png")
add_custom_target(miner_payload ALL
  COMMAND "${CMAKE_COMMAND}" -E make_directory "$<TARGET_FILE_DIR:StarlightMiner>/assets"
  COMMAND "${CMAKE_COMMAND}" -E copy_if_different ${assets} "$<TARGET_FILE_DIR:StarlightMiner>/assets"
  COMMAND "${CMAKE_COMMAND}" -E copy_if_different ${shader_outputs} "$<TARGET_FILE_DIR:StarlightMiner>/assets"
  DEPENDS StarlightMiner VERBATIM)
install(TARGETS StarlightMiner RUNTIME DESTINATION .)
install(FILES ${assets} ${shader_outputs} DESTINATION assets)
install(FILES README.md DESTINATION .)
enable_testing()
add_test(NAME deterministic_rules COMMAND StarlightMiner --self-test)
add_executable(miner_luna_check luna-check.cpp)
target_compile_features(miner_luna_check PRIVATE cxx_std_17)
target_compile_definitions(miner_luna_check PRIVATE UNICODE _UNICODE NOMINMAX WIN32_LEAN_AND_MEAN VK_USE_PLATFORM_WIN32_KHR)
target_compile_options(miner_luna_check PRIVATE /utf-8 /W4 /EHsc)
set_property(TARGET miner_luna_check PROPERTY MSVC_RUNTIME_LIBRARY "MultiThreaded$<$<CONFIG:Debug>:Debug>")
target_link_libraries(miner_luna_check PRIVATE Vulkan::Vulkan windowscodecs ole32 user32 gdi32)
add_dependencies(miner_luna_check miner_payload)
add_test(NAME luna_staged COMMAND miner_luna_check "$<TARGET_FILE_DIR:StarlightMiner>/assets/luna.glb")
add_test(NAME luna_reject_raw COMMAND miner_luna_check "${asset_root}/luna.glb" --reject-raw)