.PHONY: check evidence
check: render tile.vert.spv tile.frag.spv
	rm -f before.ppm after.ppm
	node export.cjs
	./render before.board before.ppm
	./render after.board after.ppm
	python3 check.py

evidence:
	bash evidence.sh

.PHONY: materials
materials: render tile.vert.spv
	rm -f pbr.ppm stylized.ppm tile.pbr.spv tile.stylized.spv after.board
	glslangValidator -V -DM1=0 tile.frag -o tile.pbr.spv
	glslangValidator -V -DM1=1 tile.frag -o tile.stylized.spv
	spirv-val --target-env vulkan1.0 tile.pbr.spv
	spirv-val --target-env vulkan1.0 tile.stylized.spv
	node export.cjs
	./render after.board pbr.ppm pbr
	./render after.board stylized.ppm stylized
	python3 materials.py

render: render.cpp
	$(CXX) -std=c++17 -O2 -Wall -Wextra $< -lvulkan -o $@

%.spv: %
	glslangValidator -V $< -o $@